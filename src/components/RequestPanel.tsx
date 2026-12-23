import { useMemo, useState } from "react";
import { checkSafety } from "../core/safety";
import { detectDeadlock } from "../core/deadlock";
import { handleRequest, releaseResources } from "../core/request";
import type {
  ProcessId,
  RejectionCode,
  ReleaseOutcome,
  RequestOutcome,
  SystemState,
} from "../core/types";
import { NumberInput } from "./NumberInput";
import { ComparePanel } from "./ComparePanel";

const CODE_LABEL: Record<RejectionCode, string> = {
  ILLEGAL_INPUT: "输入非法",
  EXCEEDS_NEED: "超过尚需量",
  EXCEEDS_AVAILABLE: "超过可用量",
  UNSAFE_AFTER_TRIAL: "试分配后不安全",
};

interface VectorInputProps {
  resources: string[];
  value: number[];
  ariaPrefix: string;
  onChange: (next: number[]) => void;
}

function VectorInput({ resources, value, ariaPrefix, onChange }: VectorInputProps) {
  return (
    <div className="vector-input">
      {resources.map((resource, j) => (
        <label key={resource}>
          <span>{resource}</span>
          <NumberInput
            value={value[j] ?? 0}
            min={0}
            ariaLabel={`${ariaPrefix} ${resource}`}
            onCommit={(raw) => {
              const next = [...value];
              next[j] = Math.max(0, raw);
              onChange(next);
            }}
          />
        </label>
      ))}
    </div>
  );
}

type PipeState = "ok" | "fail" | "rollback" | "skip";

function buildPipeline(outcome: RequestOutcome): Array<{ label: string; state: PipeState }> {
  const code = outcome.code;
  if (code === "ILLEGAL_INPUT") {
    return [
      { label: "输入校验", state: "fail" },
      { label: "≤ 尚需", state: "skip" },
      { label: "≤ 可用", state: "skip" },
      { label: "试分配", state: "skip" },
      { label: "验安全", state: "skip" },
      { label: "拒绝", state: "fail" },
    ];
  }
  if (code === "EXCEEDS_NEED") {
    return [
      { label: "输入校验", state: "ok" },
      { label: "≤ 尚需", state: "fail" },
      { label: "≤ 可用", state: "skip" },
      { label: "试分配", state: "skip" },
      { label: "验安全", state: "skip" },
      { label: "拒绝", state: "fail" },
    ];
  }
  if (code === "EXCEEDS_AVAILABLE") {
    return [
      { label: "输入校验", state: "ok" },
      { label: "≤ 尚需", state: "ok" },
      { label: "≤ 可用", state: "fail" },
      { label: "试分配", state: "skip" },
      { label: "验安全", state: "skip" },
      { label: "拒绝", state: "fail" },
    ];
  }
  if (code === "UNSAFE_AFTER_TRIAL") {
    return [
      { label: "输入校验", state: "ok" },
      { label: "≤ 尚需", state: "ok" },
      { label: "≤ 可用", state: "ok" },
      { label: "试分配", state: "ok" },
      { label: "验安全", state: "fail" },
      { label: "回滚", state: "rollback" },
    ];
  }
  return [
    { label: "输入校验", state: "ok" },
    { label: "≤ 尚需", state: "ok" },
    { label: "≤ 可用", state: "ok" },
    { label: "试分配", state: "ok" },
    { label: "验安全", state: "ok" },
    { label: "授予", state: "ok" },
  ];
}

function RequestPipeline({ outcome }: { outcome: RequestOutcome }) {
  const stages = buildPipeline(outcome);
  const symbol: Record<PipeState, string> = {
    ok: "✓",
    fail: "✕",
    rollback: "↺",
    skip: "·",
  };
  return (
    <div className="pipeline" aria-label="请求处理流水线">
      {stages.map((stage, idx) => (
        <span key={stage.label} className="pipe-wrap">
          <span className={`pipe-step pipe-${stage.state}`}>
            <span className="pipe-sym">{symbol[stage.state]}</span>
            {stage.label}
          </span>
          {idx < stages.length - 1 && (
            <span className="pipe-arrow" aria-hidden="true">
              →
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

function StateCompare({ processId, outcome }: { processId: ProcessId; outcome: RequestOutcome }) {
  const index = outcome.before.processes.indexOf(processId);
  if (index < 0) return null;

  const rows: Array<[string, SystemState]> = [["处理前", outcome.before]];
  if (outcome.trial) rows.push(["试分配", outcome.trial]);
  rows.push(["处理后", outcome.after]);

  return (
    <table className="compare">
      <thead>
        <tr>
          <th>阶段</th>
          <th className="num">可用量</th>
          <th className="num">{processId} 已持有</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, snapshot]) => (
          <tr key={label}>
            <td>{label}</td>
            <td className="mono num">[{snapshot.available.join(", ")}]</td>
            <td className="mono num">[{snapshot.allocation[index].join(", ")}]</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RequestOutcomeView({ processId, outcome }: { processId: ProcessId; outcome: RequestOutcome }) {
  const safety = outcome.safety;
  return (
    <div className={`outcome ${outcome.accepted ? "outcome-ok" : "outcome-reject"}`}>
      <p className="outcome-head">
        <strong>{outcome.accepted ? "✓ 已授予" : "✕ 已拒绝"}</strong>
        {outcome.code && (
          <span className="pill">
            {CODE_LABEL[outcome.code]} ({outcome.code})
          </span>
        )}
      </p>
      <RequestPipeline outcome={outcome} />
      <p>{outcome.message}</p>
      <StateCompare processId={processId} outcome={outcome} />

      {safety && (
        <details className="trial-trace">
          <summary>
            查看试分配安全性检查轨迹（{safety.safe ? "安全" : "不安全"} · {safety.steps.length} 步）
          </summary>
          <div className="trial-trace-body">
            {safety.safe ? (
              <p className="mono small">安全序列：{safety.sequence.join(" → ")}</p>
            ) : (
              <p className="small reject-text">{safety.stopReason}</p>
            )}
            <table className="compare">
              <thead>
                <tr>
                  <th className="num">步</th>
                  <th className="num">work</th>
                  <th>选中</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {safety.steps.map((step) => (
                  <tr key={step.index}>
                    <td className="mono num">{step.index + 1}</td>
                    <td className="mono num">[{step.work.join(", ")}]</td>
                    <td className="mono">{step.chosen ?? "—"}</td>
                    <td className="wrap">{step.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

interface ReleaseResultRecord {
  processId: ProcessId;
  outcome: ReleaseOutcome;
  /** 该结果对应的状态快照；仅当它仍是当前状态时才展示，避免外部改状态后残留旧数字 */
  anchor: SystemState;
  beforeSafe: boolean;
  beforeDeadlocked: boolean;
  afterSafe: boolean;
  afterDeadlocked: boolean;
}

function ReleaseOutcomeView({ record }: { record: ReleaseResultRecord }) {
  const { processId, outcome, beforeSafe, beforeDeadlocked, afterSafe, afterDeadlocked } = record;
  const beforeIndex = outcome.before.processes.indexOf(processId);
  const afterIndex = outcome.after.processes.indexOf(processId);
  const safeChanged = beforeSafe !== afterSafe;
  const deadlockChanged = beforeDeadlocked !== afterDeadlocked;

  return (
    <div className={`outcome ${outcome.accepted ? "outcome-ok" : "outcome-reject"}`}>
      <p className="outcome-head">
        <strong>{outcome.accepted ? "✓ 已释放" : "✕ 已拒绝"}</strong>
      </p>
      <p>{outcome.message}</p>
      <p className="mono small">
        可用量：[{outcome.before.available.join(", ")}] → [{outcome.after.available.join(", ")}]
      </p>
      <p className="mono small">
        {processId} 已持有：[
        {beforeIndex >= 0 ? outcome.before.allocation[beforeIndex].join(", ") : "—"}] → [
        {afterIndex >= 0 ? outcome.after.allocation[afterIndex].join(", ") : "—"}]
      </p>
      {outcome.accepted && (
        <div className="release-diff">
          <div className="release-diff-row">
            <span>安全性：</span>
            <strong className={safeChanged ? "diff-highlight" : ""}>
              {beforeSafe ? "安全" : "不安全"} → {afterSafe ? "安全" : "不安全"}
            </strong>
            {outcome.safety?.safe && outcome.safety.sequence.length > 0 && (
              <span className="mono small">（{outcome.safety.sequence.join(" → ")}）</span>
            )}
          </div>
          <div className="release-diff-row">
            <span>实际死锁：</span>
            <strong className={deadlockChanged ? "diff-highlight" : ""}>
              {beforeDeadlocked ? "已死锁" : "未死锁"} → {afterDeadlocked ? "已死锁" : "未死锁"}
            </strong>
            {beforeDeadlocked && !afterDeadlocked && (
              <span className="badge badge-safe">已解除死锁</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 全为 0 的请求或释放不构成一次操作，不允许提交。 */
function isZeroVector(vector: number[]): boolean {
  return vector.every((value) => value === 0);
}

/** 为当前选中进程计算 3 类拒绝的快捷测试向量（只填不提交）。 */
function computeQuickSamples(
  state: SystemState,
  processId: ProcessId,
  procNeed: number[],
): Array<{ label: string; vector: number[]; title: string }> {
  const samples: Array<{ label: string; vector: number[]; title: string }> = [];
  const r = state.resources.length;
  if (r === 0) return samples;

  // 1. 超过尚需量
  const exceedNeed = state.resources.map(() => 0);
  exceedNeed[0] = (procNeed[0] ?? 0) + 1;
  samples.push({
    label: "试超尚需",
    vector: exceedNeed,
    title: `填入 [${exceedNeed.join(", ")}] 测试 EXCEEDS_NEED`,
  });

  // 2. 不超尚需但超过可用量
  const availIdx = procNeed.findIndex((n, j) => n > state.available[j]);
  if (availIdx >= 0) {
    const exceedAvail = state.resources.map(() => 0);
    exceedAvail[availIdx] = state.available[availIdx] + 1;
    samples.push({
      label: "试超可用",
      vector: exceedAvail,
      title: `填入 [${exceedAvail.join(", ")}] 测试 EXCEEDS_AVAILABLE`,
    });
  }

  // 3. 试分配后不安全（UNSAFE_AFTER_TRIAL）
  let unsafeVec: number[] | null = null;
  const procIdx = state.processes.indexOf(processId);
  const pending = procIdx >= 0 ? state.requests[procIdx] : null;
  if (pending && !isZeroVector(pending)) {
    if (handleRequest(state, processId, pending).code === "UNSAFE_AFTER_TRIAL") {
      unsafeVec = [...pending];
    }
  }
  if (!unsafeVec) {
    for (let j = 0; j < r && !unsafeVec; j += 1) {
      const upper = Math.min(procNeed[j] ?? 0, state.available[j] ?? 0);
      for (let amount = upper; amount >= 1; amount -= 1) {
        const candidate = state.resources.map(() => 0);
        candidate[j] = amount;
        if (handleRequest(state, processId, candidate).code === "UNSAFE_AFTER_TRIAL") {
          unsafeVec = candidate;
          break;
        }
      }
    }
  }
  if (unsafeVec) {
    samples.push({
      label: "试不安全",
      vector: unsafeVec,
      title: `填入 [${unsafeVec.join(", ")}] 测试 UNSAFE_AFTER_TRIAL`,
    });
  }

  return samples;
}

interface RequestPanelProps {
  state: SystemState;
  onRequest: (processId: ProcessId, vector: number[], outcome: RequestOutcome) => void;
  onRelease: (processId: ProcessId, vector: number[], outcome: ReleaseOutcome) => void;
  onApplyDirect: (next: SystemState, detail: string) => void;
}

type OpTab = "request" | "release" | "compare";

export function RequestPanel({
  state,
  onRequest,
  onRelease,
  onApplyDirect,
}: RequestPanelProps) {
  const [activeTab, setActiveTab] = useState<OpTab>("request");
  const [requestProcessId, setRequestProcessId] = useState<ProcessId>(state.processes[0]);
  const [releaseProcessId, setReleaseProcessId] = useState<ProcessId>(state.processes[0]);
  const [request, setRequest] = useState<number[]>(() => state.resources.map(() => 0));
  const [release, setRelease] = useState<number[]>(() => state.resources.map(() => 0));
  const [requestResult, setRequestResult] = useState<{
    processId: ProcessId;
    outcome: RequestOutcome;
    anchor: SystemState;
  } | null>(null);
  const [releaseResult, setReleaseResult] = useState<ReleaseResultRecord | null>(null);

  const requestEmpty = isZeroVector(request);
  const releaseEmpty = isZeroVector(release);

  const reqIdx = Math.max(0, state.processes.indexOf(requestProcessId));
  const reqNeed = state.max[reqIdx]?.map((m, j) => m - state.allocation[reqIdx][j]) ?? [];
  const quickSamples = useMemo(
    () => computeQuickSamples(state, requestProcessId, reqNeed),
    [state, requestProcessId, reqNeed],
  );

  const relIdx = Math.max(0, state.processes.indexOf(releaseProcessId));
  const relAlloc = state.allocation[relIdx] ?? [];
  const canFillAllRelease = relAlloc.some((v) => v > 0);

  const submitRequest = () => {
    const outcome = handleRequest(state, requestProcessId, request);
    // 记录结果所属的状态：授予时是处理后的状态，拒绝时是当前状态
    setRequestResult({
      processId: requestProcessId,
      outcome,
      anchor: outcome.accepted ? outcome.after : state,
    });
    onRequest(requestProcessId, request, outcome);
    if (outcome.accepted) {
      setRequest(state.resources.map(() => 0));
    }
  };

  const submitRelease = () => {
    const beforeSafe = checkSafety(state).safe;
    const beforeDeadlocked = detectDeadlock(state).deadlocked;
    const outcome = releaseResources(state, releaseProcessId, release);
    const afterSafe = outcome.accepted ? (outcome.safety?.safe ?? beforeSafe) : beforeSafe;
    const afterDeadlocked = outcome.accepted
      ? detectDeadlock(outcome.after).deadlocked
      : beforeDeadlocked;

    setReleaseResult({
      processId: releaseProcessId,
      outcome,
      anchor: outcome.accepted ? outcome.after : state,
      beforeSafe,
      beforeDeadlocked,
      afterSafe,
      afterDeadlocked,
    });
    onRelease(releaseProcessId, release, outcome);
    if (outcome.accepted) {
      setRelease(state.resources.map(() => 0));
    }
  };

  return (
    <section className="card op-card">
      <div className="card-head compact-head">
        <div>
          <h2>实验操作台</h2>
          <p className="subnote">发起请求、释放资源，或对比直接分配与银行家算法</p>
        </div>
      </div>

      <div className="segmented segmented-3" role="tablist" aria-label="操作类型">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "request"}
          className={`seg-btn${activeTab === "request" ? " active" : ""}`}
          onClick={() => setActiveTab("request")}
        >
          发起请求
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "release"}
          className={`seg-btn${activeTab === "release" ? " active" : ""}`}
          onClick={() => setActiveTab("release")}
        >
          释放资源
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "compare"}
          className={`seg-btn${activeTab === "compare" ? " active" : ""}`}
          onClick={() => setActiveTab("compare")}
        >
          双路径对比
        </button>
      </div>

      {activeTab === "request" && (
        <div className="op-body" role="tabpanel">
          <div className="context-bar">
            <span>
              {requestProcessId} 尚需 <strong className="mono">[{reqNeed.join(", ")}]</strong>
            </span>
            <span className="context-sep">·</span>
            <span>
              当前可用 <strong className="mono">[{state.available.join(", ")}]</strong>
            </span>
          </div>

          <div className="form-row">
            <label className="field">
              进程
              <select
                value={requestProcessId}
                onChange={(event) => setRequestProcessId(event.target.value)}
              >
                {state.processes.map((process) => (
                  <option key={process} value={process}>
                    {process}
                  </option>
                ))}
              </select>
            </label>
            <VectorInput
              resources={state.resources}
              value={request}
              ariaPrefix="请求"
              onChange={setRequest}
            />
          </div>

          {quickSamples.length > 0 && (
            <div className="quick-row">
              <span className="quick-label">快捷填入：</span>
              {quickSamples.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  className="quick-chip"
                  title={sample.title}
                  onClick={() => setRequest([...sample.vector])}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          )}

          <div className="op-actions">
            <button type="button" className="primary" onClick={submitRequest} disabled={requestEmpty}>
              提交请求
            </button>
            {requestEmpty && <span className="hint-inline">填写至少一项 &gt; 0 即可提交</span>}
          </div>

          {requestResult && requestResult.anchor === state && (
            <RequestOutcomeView processId={requestResult.processId} outcome={requestResult.outcome} />
          )}
        </div>
      )}

      {activeTab === "release" && (
        <div className="op-body" role="tabpanel">
          <div className="context-bar">
            <span>
              {releaseProcessId} 已持有 <strong className="mono">[{relAlloc.join(", ")}]</strong>
            </span>
            {canFillAllRelease && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setRelease([...relAlloc])}
              >
                填入全部持有
              </button>
            )}
          </div>

          <div className="form-row">
            <label className="field">
              进程
              <select
                value={releaseProcessId}
                onChange={(event) => setReleaseProcessId(event.target.value)}
              >
                {state.processes.map((process) => (
                  <option key={process} value={process}>
                    {process}
                  </option>
                ))}
              </select>
            </label>
            <VectorInput
              resources={state.resources}
              value={release}
              ariaPrefix="释放"
              onChange={setRelease}
            />
          </div>

          <div className="op-actions">
            <button type="button" className="primary" onClick={submitRelease} disabled={releaseEmpty}>
              释放资源
            </button>
            {releaseEmpty && <span className="hint-inline">填写至少一项 &gt; 0 即可释放</span>}
          </div>

          {releaseResult && releaseResult.anchor === state && (
            <ReleaseOutcomeView record={releaseResult} />
          )}
        </div>
      )}

      {activeTab === "compare" && (
        <ComparePanel state={state} onApplyDirect={onApplyDirect} />
      )}
    </section>
  );
}
