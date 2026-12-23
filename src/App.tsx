import { useEffect, useMemo, useState } from "react";
import { CASES } from "./data/cases";
import { checkSafety } from "./core/safety";
import { detectDeadlock } from "./core/deadlock";
import { cloneState } from "./core/state";
import { validateState } from "./core/validate";
import { buildEvidence, createRecord, toMarkdown } from "./core/evidence";
import type { EvidenceBundle, OperationKind, OperationRecord } from "./core/evidence";
import type { LabCase, ProcessId, ReleaseOutcome, RequestOutcome, SystemState } from "./core/types";
import { SafetyPanel } from "./components/SafetyPanel";
import { DeadlockPanel } from "./components/DeadlockPanel";
import { RequestPanel } from "./components/RequestPanel";
import { StateEditor } from "./components/StateEditor";
import type { EditCause } from "./components/StateEditor";
import { EvidencePanel } from "./components/EvidencePanel";

const CASE_SHORT_LABEL: Record<LabCase["kind"], string> = {
  safe: "安全状态",
  unsafe: "不安全但未死锁",
  deadlock: "实际死锁",
};

const CASE_STEP_NUM = ["①", "②", "③"];

type DetailTab = "safety" | "deadlock" | "evidence";

interface ChangeFeedback {
  cause: EditCause | "request-op" | "release-op" | "direct-alloc" | "restore";
  detail: string;
  prevSafe: boolean | null;
  prevDeadlocked: boolean | null;
  tick: number;
}

function stamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function causalExplanation(cause: ChangeFeedback["cause"]): string {
  switch (cause) {
    case "max":
      return "改动最大需求（Max）仅影响尚需量与安全性检查；实际死锁判定不看 Max，保持不变。";
    case "request":
      return "改动眼下等待仅影响实际死锁归约；安全性检查只看 Max 假设，保持不变。";
    case "allocation":
    case "total":
      return "可用量已按守恒（总量 − 已分配）自动重算，安全性与死锁判定已同步刷新。";
    case "structure":
    case "import":
      return "进程或整体状态已更新，两套判定均已重新计算。";
    case "direct-alloc":
      return "已按路径 A 跳过安全性检查直接分配，请观察上方「安全性」与「实际死锁」的独立结果。";
    case "restore":
      return "已恢复到历史状态快照，安全性与实际死锁已同步复检。";
    case "request-op":
    case "release-op":
      return "资源变动后已自动复检安全性与实际死锁状态。";
  }
}

const FIRST_CASE = CASES[0];

export default function App() {
  const [caseId, setCaseId] = useState<string>(FIRST_CASE.id);
  const [state, setState] = useState<SystemState>(() => cloneState(FIRST_CASE.state));
  const [dirty, setDirty] = useState(false);
  const [version, setVersion] = useState(0);
  const [history, setHistory] = useState<OperationRecord[]>(() => [
    createRecord(0, "load", `载入案例 ${FIRST_CASE.id}`, cloneState(FIRST_CASE.state)),
  ]);
  const [detailTab, setDetailTab] = useState<DetailTab>("safety");
  const [sideBySide, setSideBySide] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [lastChange, setLastChange] = useState<ChangeFeedback | null>(null);
  const [pendingCase, setPendingCase] = useState<LabCase | null>(null);

  useEffect(() => {
    if (!showGuide) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowGuide(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showGuide]);

  const current = CASES.find((item) => item.id === caseId) ?? FIRST_CASE;
  const errors = useMemo(() => validateState(state), [state]);
  const safety = useMemo(
    () => (errors.length === 0 ? checkSafety(state) : null),
    [state, errors.length],
  );
  const deadlock = useMemo(
    () => (errors.length === 0 ? detectDeadlock(state) : null),
    [state, errors.length],
  );

  const currentKind: LabCase["kind"] | null = !safety || !deadlock
    ? null
    : deadlock.deadlocked
      ? "deadlock"
      : safety.safe
        ? "safe"
        : "unsafe";

  const hasActiveWaiting = useMemo(
    () => state.requests.some((req) => req !== null && req.some((v) => v > 0)),
    [state.requests],
  );

  const matchesBaseline =
    safety !== null &&
    deadlock !== null &&
    safety.safe === current.expected.safe &&
    deadlock.deadlocked === current.expected.deadlocked;

  const safetyFlipped =
    lastChange !== null &&
    safety !== null &&
    lastChange.prevSafe !== null &&
    lastChange.prevSafe !== safety.safe;

  const deadlockFlipped =
    lastChange !== null &&
    deadlock !== null &&
    lastChange.prevDeadlocked !== null &&
    lastChange.prevDeadlocked !== deadlock.deadlocked;

  const appendRecord = (
    kind: OperationKind,
    summary: string,
    nextState: SystemState,
    extra: Partial<Omit<OperationRecord, "index" | "at" | "kind" | "summary" | "state">> = {},
  ) => {
    setHistory((prev) => {
      const index = prev.length;
      const record = createRecord(index, kind, summary, nextState, extra);
      const last = prev[prev.length - 1];
      if (kind === "edit" && last?.kind === "edit") {
        return [...prev.slice(0, -1), { ...record, index: index - 1 }];
      }
      return [...prev, record];
    });
  };

  const loadCase = (item: LabCase) => {
    const initial = cloneState(item.state);
    setCaseId(item.id);
    setState(initial);
    setDirty(false);
    setLastChange(null);
    setPendingCase(null);
    setVersion((value) => value + 1);
    setHistory([createRecord(0, "load", `载入案例 ${item.id}`, initial)]);
  };

  const requestSwitchCase = (item: LabCase) => {
    if (item.id === caseId) return;
    const hasSignificantHistory =
      dirty && history.some((rec) => rec.kind === "request" || rec.kind === "release");
    if (hasSignificantHistory) {
      setPendingCase(item);
      return;
    }
    loadCase(item);
  };

  const resetCase = () => {
    const initial = cloneState(current.state);
    setState(initial);
    setDirty(false);
    setLastChange(null);
    setPendingCase(null);
    setVersion((value) => value + 1);
    appendRecord("reset", "重置到案例初始状态", initial);
  };

  const restoreSnapshot = (record: OperationRecord) => {
    const restored = cloneState(record.state);
    setLastChange({
      cause: "restore",
      detail: `恢复到记录 #${record.index} 的快照`,
      prevSafe: safety ? safety.safe : null,
      prevDeadlocked: deadlock ? deadlock.deadlocked : null,
      tick: Date.now(),
    });
    setState(restored);
    setDirty(true);
    setVersion((value) => value + 1);
    appendRecord("edit", `恢复到记录 #${record.index} 的状态快照`, restored);
  };

  const applyEdit = (next: SystemState, cause: EditCause, detail?: string) => {
    setLastChange({
      cause,
      detail: detail ?? "编辑状态",
      prevSafe: safety ? safety.safe : null,
      prevDeadlocked: deadlock ? deadlock.deadlocked : null,
      tick: Date.now(),
    });
    setState(next);
    setDirty(true);
    appendRecord("edit", detail ?? "编辑状态", next);
  };

  const applyDirectAllocation = (next: SystemState, detail: string) => {
    setLastChange({
      cause: "direct-alloc",
      detail,
      prevSafe: safety ? safety.safe : null,
      prevDeadlocked: deadlock ? deadlock.deadlocked : null,
      tick: Date.now(),
    });
    setState(next);
    setDirty(true);
    appendRecord("edit", detail, next);
  };

  const handleRequestOperation = (
    processId: ProcessId,
    vector: number[],
    outcome: RequestOutcome,
  ) => {
    if (outcome.accepted) {
      setLastChange({
        cause: "request-op",
        detail: `${processId} 请求 [${vector.join(", ")}] 已授予`,
        prevSafe: safety ? safety.safe : null,
        prevDeadlocked: deadlock ? deadlock.deadlocked : null,
        tick: Date.now(),
      });
      setState(outcome.after);
      setDirty(true);
    }
    appendRecord(
      "request",
      `${processId} 请求 [${vector.join(", ")}]：${outcome.accepted ? "已接受" : "已拒绝"}`,
      outcome.accepted ? outcome.after : state,
      {
        processId,
        vector,
        accepted: outcome.accepted,
        code: outcome.code,
        message: outcome.message,
        trial: outcome.trial,
      },
    );
  };

  const handleReleaseOperation = (
    processId: ProcessId,
    vector: number[],
    outcome: ReleaseOutcome,
  ) => {
    if (outcome.accepted) {
      setLastChange({
        cause: "release-op",
        detail: `${processId} 释放 [${vector.join(", ")}]`,
        prevSafe: safety ? safety.safe : null,
        prevDeadlocked: deadlock ? deadlock.deadlocked : null,
        tick: Date.now(),
      });
      setState(outcome.after);
      setDirty(true);
    }
    appendRecord(
      "release",
      `${processId} 释放 [${vector.join(", ")}]：${outcome.accepted ? "已接受" : "已拒绝"}`,
      outcome.accepted ? outcome.after : state,
      {
        processId,
        vector,
        accepted: outcome.accepted,
        message: outcome.message,
      },
    );
  };

  const makeBundle = (): EvidenceBundle | null => {
    if (!safety || !deadlock) return null;
    return buildEvidence(current, state, safety, deadlock, history);
  };

  const exportEvidence = () => {
    const bundle = makeBundle();
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${state.id}_evidence_${stamp()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const copyEvidence = async (): Promise<boolean> => {
    const bundle = makeBundle();
    if (!bundle) return false;
    try {
      await navigator.clipboard.writeText(toMarkdown(bundle));
      return true;
    } catch {
      return false;
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div>
            <p className="eyebrow">操作系统原理 · 课内实践 · 题目四</p>
            <h1>资源分配安全性与死锁状态辨析</h1>
          </div>
          <div className="topbar-actions">
            <button type="button" className="top-btn" onClick={() => setShowGuide(true)}>
              ? 原理速览
            </button>
            <button
              type="button"
              className="top-btn top-btn-accent"
              onClick={exportEvidence}
              disabled={!safety || !deadlock}
            >
              导出证据
            </button>
          </div>
        </div>
      </header>

      <div className="shell">
        {/* 顶部情景切换条：取代原 280px 左侧边栏 */}
        <nav className="scenario-bar" aria-label="实验情景">
          <div className="scenario-pills">
            <span className="scenario-label">实验情景</span>
            {CASES.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`scenario-pill${item.id === caseId ? " active" : ""}`}
                onClick={() => requestSwitchCase(item)}
              >
                <span className={`dot dot-${item.kind}`} />
                <span>
                  {CASE_STEP_NUM[idx] ?? ""} {CASE_SHORT_LABEL[item.kind]}
                </span>
              </button>
            ))}
          </div>
          <div className="scenario-right">
            {dirty && <span className="dirty-tag">已修改数据</span>}
            <button
              type="button"
              className="ghost btn-sm"
              onClick={resetCase}
              disabled={!dirty}
            >
              恢复初始
            </button>
          </div>
        </nav>

        {pendingCase && (
          <div className="switch-guard" role="alert">
            <span>
              当前情景包含未导出的请求/释放记录，切换到「{CASE_SHORT_LABEL[pendingCase.kind]}」将清空本次操作历史。
            </span>
            <div className="switch-guard-actions">
              <button type="button" className="ghost btn-sm" onClick={() => setPendingCase(null)}>
                取消
              </button>
              <button
                type="button"
                className="primary btn-sm"
                onClick={() => loadCase(pendingCase)}
              >
                确认切换
              </button>
            </div>
          </div>
        )}

        {/* 首屏核心：双结论红绿灯横幅 + 折叠初始基线核对 */}
        <section className="card verdict-card" aria-label="当前实时判定">
          <div className="verdict-meta">
            <p className="verdict-summary">
              <strong>{current.title}</strong>
              <span className="verdict-sep">·</span>
              <span>{current.summary}</span>
            </p>
          </div>

          {errors.length > 0 ? (
            <div className="banner" role="alert">
              <strong>状态校验未通过</strong>
              <ul>
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          ) : (
            safety &&
            deadlock && (
              <>
                <div className="verdict-grid">
                  {/* 左卡：安全性检查（Max 假设） */}
                  <div
                    key={`safety-${safetyFlipped ? lastChange?.tick : "steady"}`}
                    className={`verdict-box ${
                      safety.safe ? "verdict-safe" : "verdict-unsafe"
                    }${safetyFlipped ? " verdict-pulse" : ""}`}
                  >
                    <div className="verdict-box-head">
                      <span className="verdict-dim">① 安全性（按最大需求 Max 预测）</span>
                      {safetyFlipped && (
                        <span className="diff-pill">
                          {lastChange.prevSafe ? "安全 → 不安全" : "不安全 → 安全"}
                        </span>
                      )}
                    </div>
                    <div className="verdict-status">
                      <span className={`status-lamp ${safety.safe ? "lamp-safe" : "lamp-unsafe"}`}>
                        {safety.safe ? "✓ 安全" : "▲ 不安全"}
                      </span>
                    </div>
                    {safety.safe ? (
                      <div className="verdict-detail">
                        <span className="detail-label">安全序列：</span>
                        <span className="seq-chain">
                          {safety.sequence.map((pid, idx) => (
                            <span key={pid} className="seq-item">
                              <span className="seq-node mono">{pid}</span>
                              {idx < safety.sequence.length - 1 && (
                                <span className="seq-arrow" aria-hidden="true">
                                  →
                                </span>
                              )}
                            </span>
                          ))}
                        </span>
                      </div>
                    ) : (
                      <p className="verdict-detail">
                        第 {safety.steps.length} 步停滞：按最大需求预测，当前可用量不足以满足任一未完成进程。
                      </p>
                    )}
                  </div>

                  {/* 右卡：实际死锁判定（当前等待归约） */}
                  <div
                    key={`deadlock-${deadlockFlipped ? lastChange?.tick : "steady"}`}
                    className={`verdict-box ${
                      deadlock.deadlocked ? "verdict-deadlock" : "verdict-safe"
                    }${deadlockFlipped ? " verdict-pulse" : ""}`}
                  >
                    <div className="verdict-box-head">
                      <span className="verdict-dim">② 实际死锁（按眼下等待请求归约）</span>
                      {deadlockFlipped && (
                        <span className="diff-pill">
                          {lastChange.prevDeadlocked ? "已死锁 → 未死锁" : "未死锁 → 已死锁"}
                        </span>
                      )}
                    </div>
                    <div className="verdict-status">
                      <span
                        className={`status-lamp ${
                          deadlock.deadlocked ? "lamp-deadlock" : "lamp-safe"
                        }`}
                      >
                        {deadlock.deadlocked ? "✕ 已死锁" : "✓ 未死锁"}
                      </span>
                    </div>
                    {deadlock.deadlocked ? (
                      <p className="verdict-detail">
                        死锁阻塞进程（stuck）：
                        <strong className="mono"> {deadlock.stuck.join("、")}</strong>
                        {deadlock.waitEdges.length > 0 ? "，存在等待环且无人可推进。" : "，无人可推进。"}
                      </p>
                    ) : hasActiveWaiting ? (
                      <div className="verdict-detail">
                        <span className="detail-label">可按序推进：</span>
                        <span className="seq-chain">
                          {deadlock.reducible.map((pid, idx) => (
                            <span key={pid} className="seq-item">
                              <span className="seq-node mono">{pid}</span>
                              {idx < deadlock.reducible.length - 1 && (
                                <span className="seq-arrow" aria-hidden="true">
                                  →
                                </span>
                              )}
                            </span>
                          ))}
                        </span>
                      </div>
                    ) : (
                      <p className="verdict-detail">
                        当前无阻塞等待，全部进程均可继续推进。
                      </p>
                    )}
                  </div>
                </div>

                {/* 核心教学辨析提示：不安全但未死锁时点亮 */}
                {currentKind === "unsafe" && (
                  <div className="insight-bar">
                    <strong>核心辨析：不安全 ≠ 死锁</strong>
                    <span>
                      —— 按最大需求（Max）预测暂无安全序列，但按眼下实际请求仍可全部推进，系统尚未卡死。
                    </span>
                  </div>
                )}

                {/* 改参因果反馈条：配合现场验收修改 Max / 等待 */}
                {lastChange && (
                  <div className="change-bar" role="status">
                    <span className="change-badge">刚刚操作</span>
                    <span>
                      <strong>{lastChange.detail}</strong> · {causalExplanation(lastChange.cause)}
                    </span>
                  </div>
                )}

                {/* 折叠基线核对：取代原本令人困惑的“初始预期：...”单行文本 */}
                <details className="baseline-fold">
                  <summary>
                    <span>核对案例初始预期（静态参考，以实时计算为准）</span>
                    <span
                      className={`baseline-tag ${
                        matchesBaseline && !dirty ? "baseline-match" : "baseline-diff"
                      }`}
                    >
                      {matchesBaseline && !dirty
                        ? "与当前实时判定一致 ✓"
                        : matchesBaseline
                          ? "数据已修改 · 结论与初始一致"
                          : "结论已较初始预期发生变化"}
                    </span>
                  </summary>
                  <div className="baseline-body">
                    <table className="baseline-table">
                      <thead>
                        <tr>
                          <th>核对项</th>
                          <th>案例初始预期（静态）</th>
                          <th>当前实时判定</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>安全性（Max 假设）</td>
                          <td>{current.expected.safe ? "安全" : "不安全"}</td>
                          <td>{safety.safe ? "安全" : "不安全"}</td>
                        </tr>
                        <tr>
                          <td>实际死锁（当前等待）</td>
                          <td>{current.expected.deadlocked ? "已死锁" : "未死锁"}</td>
                          <td>{deadlock.deadlocked ? "已死锁" : "未死锁"}</td>
                        </tr>
                        <tr>
                          <td>关键序列 / 阻塞进程</td>
                          <td className="mono">
                            {current.expected.safeSequence?.length
                              ? `安全序列：${current.expected.safeSequence.join(" → ")}`
                              : current.expected.stuck?.length
                                ? `阻塞进程：${current.expected.stuck.join("、")}`
                                : current.expected.reducibleOrder?.length
                                  ? `可推进顺序：${current.expected.reducibleOrder.join(" → ")}`
                                  : "—"}
                          </td>
                          <td className="mono">
                            {safety.safe
                              ? `安全序列：${safety.sequence.join(" → ")}`
                              : deadlock.stuck.length > 0
                                ? `阻塞进程：${deadlock.stuck.join("、")}`
                                : `可推进顺序：${deadlock.reducible.join(" → ")}`}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            )
          )}
        </section>

        {/* 中段双栏主工作台：左状态板 + 右实验操作台 */}
        <div className="workbench">
          <StateEditor state={state} onChange={applyEdit} />

          {/* 进程名单或资源类型数变化（移除/添加进程、导入 JSON）时重建表单 */}
          <RequestPanel
            key={`${caseId}-${version}-${state.resources.length}-${state.processes.join(",")}`}
            state={state}
            onRequest={handleRequestOperation}
            onRelease={handleReleaseOperation}
            onApplyDirect={applyDirectAllocation}
          />
        </div>

        {/* 下段：推演过程与操作证据（默认 Tab 简洁分层，支持一键并排对照） */}
        <section className="detail-deck" aria-label="推演过程与操作证据">
          <div className="deck-bar">
            <div className="deck-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={!sideBySide && detailTab === "safety"}
                className={`deck-tab${!sideBySide && detailTab === "safety" ? " active" : ""}`}
                onClick={() => {
                  setSideBySide(false);
                  setDetailTab("safety");
                }}
              >
                安全性推演
                {safety && <span className="tab-count">{safety.steps.length} 步</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!sideBySide && detailTab === "deadlock"}
                className={`deck-tab${!sideBySide && detailTab === "deadlock" ? " active" : ""}`}
                onClick={() => {
                  setSideBySide(false);
                  setDetailTab("deadlock");
                }}
              >
                死锁归约
                {deadlock && <span className="tab-count">{deadlock.steps.length} 步</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!sideBySide && detailTab === "evidence"}
                className={`deck-tab${!sideBySide && detailTab === "evidence" ? " active" : ""}`}
                onClick={() => {
                  setSideBySide(false);
                  setDetailTab("evidence");
                }}
              >
                操作记录与导出
                <span className="tab-count">{history.length} 条</span>
              </button>
            </div>
            <button
              type="button"
              className={`ghost btn-sm compare-toggle${sideBySide ? " active" : ""}`}
              onClick={() => setSideBySide((prev) => !prev)}
              disabled={!safety || !deadlock}
              title="并排对照安全性检查与实际死锁归约"
            >
              {sideBySide ? "✓ 正在并排对照" : "并排对照安全与死锁"}
            </button>
          </div>

          {sideBySide && safety && deadlock ? (
            <div className="side-by-side">
              <SafetyPanel state={state} result={safety} />
              <DeadlockPanel state={state} result={deadlock} />
            </div>
          ) : (
            <div className="deck-content">
              {detailTab === "safety" && safety && <SafetyPanel state={state} result={safety} />}
              {detailTab === "deadlock" && deadlock && (
                <DeadlockPanel state={state} result={deadlock} />
              )}
              {detailTab === "evidence" && (
                <EvidencePanel
                  history={history}
                  disabled={!safety || !deadlock}
                  onExport={exportEvidence}
                  onCopy={copyEvidence}
                  onRestore={restoreSnapshot}
                />
              )}
            </div>
          )}
        </section>

        <footer className="footer">
          离散教学模拟模型（1–4 进程、1–3 类可重复使用资源、串行无抢占）；安全性基于最大需求假设，死锁判定基于当前等待，不代表真实内核执行。
        </footer>
      </div>

      {/* 原理速览弹窗：释放首屏文字噪音 */}
      {showGuide && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h2 id="guide-title">原理速览 · 30 秒看懂本实验</h2>
              <button
                type="button"
                className="icon-remove"
                onClick={() => setShowGuide(false)}
                aria-label="关闭"
              >
                ×
              </button>
            </div>
            <div className="guide-list">
              <div className="guide-item">
                <h3>1. 三态关系：不安全 ≠ 死锁</h3>
                <p>
                  <strong>安全 ⇒ 一定未死锁</strong>；<strong>实际死锁 ⇒ 一定不安全</strong>；但
                  <strong>不安全未必已经死锁</strong>（如情景②，眼下仍有进程能拿到资源并推进）。
                </p>
              </div>
              <div className="guide-item">
                <h3>2. 两套判断各看什么数据？</h3>
                <p>
                  <strong>安全性检查</strong>使用「最大需求 Max」做最坏预测，问未来是否一定有安全完成顺序；
                  <strong>实际死锁判定</strong>只看「眼下等待」与当前持有，问现在这一刻是否谁也动不了。
                </p>
              </div>
              <div className="guide-item">
                <h3>3. 资源守恒与请求规则</h3>
                <p>
                  每类资源始终满足 <code>可用 = 总量 − 已分配</code>。发起请求依次检查：输入合法 → 不超尚需量 → 不超可用量 → 试分配 → 安全性检查；任一步不通过则回滚，原状态不变。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
