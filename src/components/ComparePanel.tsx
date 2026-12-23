import { useEffect, useMemo, useState } from "react";
import { checkSafety } from "../core/safety";
import { detectDeadlock } from "../core/deadlock";
import { handleRequest } from "../core/request";
import { cloneState } from "../core/state";
import { deriveNeed } from "../core/validate";
import type {
  DeadlockResult,
  ProcessId,
  RejectionCode,
  RequestOutcome,
  SafetyResult,
  SystemState,
} from "../core/types";
import { NumberInput } from "./NumberInput";

const CODE_LABEL: Record<RejectionCode, string> = {
  ILLEGAL_INPUT: "输入非法",
  EXCEEDS_NEED: "超过尚需量",
  EXCEEDS_AVAILABLE: "超过可用量",
  UNSAFE_AFTER_TRIAL: "试分配后不安全",
};

interface PathStep {
  status: "ok" | "fail" | "info" | "rollback";
  text: string;
}

interface DualPathResult {
  processId: ProcessId;
  vector: number[];
  direct: {
    applied: boolean;
    after: SystemState;
    safety: SafetyResult;
    deadlock: DeadlockResult;
    steps: PathStep[];
  };
  banker: {
    outcome: RequestOutcome;
    afterSafety: SafetyResult;
    afterDeadlock: DeadlockResult;
    steps: PathStep[];
  };
  conclusion: string;
}

function isZeroVector(vector: number[]): boolean {
  return vector.every((value) => value === 0);
}

function fmt(vector: number[]): string {
  return `[${vector.join(", ")}]`;
}

/** 为当前状态自动寻找一个最适合展示“直接分配 vs 银行家算法”分歧的预设请求。 */
function findPreset(state: SystemState): { processId: ProcessId; vector: number[]; label: string } | null {
  if (state.processes.length === 0 || state.resources.length === 0) return null;

  // 优先匹配报告 §3.3 的经典预设
  if (state.id === "safe_01" && state.processes.includes("P0") && state.resources.length === 3) {
    const check = handleRequest(state, "P0", [0, 3, 0]);
    if (check.code === "UNSAFE_AFTER_TRIAL") {
      return { processId: "P0", vector: [0, 3, 0], label: "经典对照：P0 [0, 3, 0]" };
    }
  }
  if (state.id === "unsafe_01" && state.processes.includes("P0") && state.resources.length === 3) {
    const check = handleRequest(state, "P0", [1, 1, 0]);
    if (check.code === "UNSAFE_AFTER_TRIAL") {
      return { processId: "P0", vector: [1, 1, 0], label: "推荐对照：P0 [1, 1, 0]" };
    }
  }

  // 通用搜索：优先找一个能触发 UNSAFE_AFTER_TRIAL 的单维或完整请求
  const need = deriveNeed(state);
  for (let i = 0; i < state.processes.length; i += 1) {
    const pid = state.processes[i];
    // 先试该进程当前等待请求
    const pending = state.requests[i];
    if (pending && !isZeroVector(pending)) {
      const outcome = handleRequest(state, pid, pending);
      if (outcome.code === "UNSAFE_AFTER_TRIAL") {
        return { processId: pid, vector: [...pending], label: `推荐对照：${pid} ${fmt(pending)}` };
      }
    }
    // 再试各资源的上限请求 min(need[i][j], available[j])
    for (let j = 0; j < state.resources.length; j += 1) {
      const upper = Math.min(need[i][j], state.available[j]);
      for (let amount = upper; amount >= 1; amount -= 1) {
        const vec = state.resources.map(() => 0);
        vec[j] = amount;
        const outcome = handleRequest(state, pid, vec);
        if (outcome.code === "UNSAFE_AFTER_TRIAL") {
          return { processId: pid, vector: vec, label: `推荐对照：${pid} ${fmt(vec)}` };
        }
      }
    }
  }

  // 若无分歧案例（如 deadlock_01 可用量为 0），回退到首个进程的当前等待或 [0,...,1]
  const firstPending = state.requests[0];
  if (firstPending && !isZeroVector(firstPending)) {
    return {
      processId: state.processes[0],
      vector: [...firstPending],
      label: `填入等待：${state.processes[0]} ${fmt(firstPending)}`,
    };
  }
  return null;
}

function simulateDualPath(
  state: SystemState,
  processId: ProcessId,
  vector: number[],
): DualPathResult {
  const index = state.processes.indexOf(processId);
  const need = deriveNeed(state);
  const procNeed = index >= 0 ? need[index] : [];

  // 路径 A：直接分配（跳过安全性检查）
  const directSteps: PathStep[] = [];
  let directApplied = false;
  let directAfter = cloneState(state);

  const exceedsNeed = index < 0 || vector.some((v, j) => v > procNeed[j]);
  const exceedsAvail = index < 0 || vector.some((v, j) => v > state.available[j]);

  if (exceedsNeed) {
    directSteps.push({ status: "fail", text: `超过尚需量 ${fmt(procNeed)}，无法分配` });
  } else {
    directSteps.push({ status: "ok", text: `未超尚需量 ${fmt(procNeed)}` });
    if (exceedsAvail) {
      directSteps.push({ status: "fail", text: `超过当前可用量 ${fmt(state.available)}，无法分配` });
    } else {
      directSteps.push({ status: "ok", text: `未超当前可用量 ${fmt(state.available)}` });
      vector.forEach((v, j) => {
        directAfter.available[j] -= v;
        directAfter.allocation[index][j] += v;
      });
      directAfter.requests[index] = null;
      directApplied = true;
      directSteps.push({
        status: "info",
        text: `直接分配生效：可用量 ${fmt(state.available)} → ${fmt(directAfter.available)}`,
      });
    }
  }

  const directSafety = checkSafety(directAfter);
  const directDeadlock = detectDeadlock(directAfter);

  // 路径 B：银行家算法（先试分配再验安全）
  const bankerOutcome = handleRequest(state, processId, vector);
  const bankerAfterSafety = checkSafety(bankerOutcome.after);
  const bankerAfterDeadlock = detectDeadlock(bankerOutcome.after);
  const bankerSteps: PathStep[] = [];

  if (bankerOutcome.code === "ILLEGAL_INPUT") {
    bankerSteps.push({ status: "fail", text: "输入校验未通过，状态不变" });
  } else if (bankerOutcome.code === "EXCEEDS_NEED") {
    bankerSteps.push({ status: "fail", text: `超过尚需量 ${fmt(procNeed)}，拒绝` });
  } else if (bankerOutcome.code === "EXCEEDS_AVAILABLE") {
    bankerSteps.push({ status: "ok", text: "未超尚需量" });
    bankerSteps.push({ status: "fail", text: `超过可用量 ${fmt(state.available)}，拒绝` });
  } else if (bankerOutcome.code === "UNSAFE_AFTER_TRIAL") {
    bankerSteps.push({ status: "ok", text: "尚需量与可用量校验通过" });
    bankerSteps.push({
      status: "info",
      text: `试分配：可用量暂变为 ${fmt(bankerOutcome.trial?.available ?? state.available)}`,
    });
    bankerSteps.push({
      status: "fail",
      text: `安全性检查失败（第 ${bankerOutcome.safety?.steps.length ?? 1} 步无候选进程）`,
    });
    bankerSteps.push({
      status: "rollback",
      text: `拒绝并回滚：状态逐位还原，可用量保持 ${fmt(bankerOutcome.after.available)}`,
    });
  } else {
    bankerSteps.push({ status: "ok", text: "尚需量与可用量校验通过" });
    bankerSteps.push({
      status: "ok",
      text: `试分配后存在安全序列：${bankerOutcome.safety?.sequence.join(" → ") ?? ""}`,
    });
    bankerSteps.push({
      status: "info",
      text: `正式授予：可用量 ${fmt(state.available)} → ${fmt(bankerOutcome.after.available)}`,
    });
  }

  // 一句话白话总结
  let conclusion: string;
  if (directApplied && bankerOutcome.code === "UNSAFE_AFTER_TRIAL") {
    conclusion = directDeadlock.deadlocked
      ? "直接分配后会陷入实际死锁；银行家算法通过试分配提前拦截并回滚，保护了原状态。"
      : "关键区别：直接分配后系统变为「不安全但仍未死锁」（眼下仍可推进）；银行家算法拒绝该请求是基于 Max 假设提前防风险，并非系统已经死锁。";
  } else if (directApplied && bankerOutcome.accepted) {
    conclusion = `两条路径一致：分配后系统仍安全（序列 ${bankerAfterSafety.sequence.join(" → ")}），请求可安全授予。`;
  } else {
    conclusion = `两条路径都在前置校验被拦截（${
      bankerOutcome.code ? CODE_LABEL[bankerOutcome.code] : "条件不满足"
    }），均不会改变系统状态。`;
  }

  return {
    processId,
    vector: [...vector],
    direct: {
      applied: directApplied,
      after: directAfter,
      safety: directSafety,
      deadlock: directDeadlock,
      steps: directSteps,
    },
    banker: {
      outcome: bankerOutcome,
      afterSafety: bankerAfterSafety,
      afterDeadlock: bankerAfterDeadlock,
      steps: bankerSteps,
    },
    conclusion,
  };
}

interface ComparePanelProps {
  state: SystemState;
  onApplyDirect: (next: SystemState, detail: string) => void;
}

const STEP_ICON: Record<PathStep["status"], string> = {
  ok: "✓",
  fail: "✕",
  info: "→",
  rollback: "↺",
};

export function ComparePanel({ state, onApplyDirect }: ComparePanelProps) {
  const [processId, setProcessId] = useState<ProcessId>(state.processes[0]);
  const [vector, setVector] = useState<number[]>(() => state.resources.map(() => 0));
  const [result, setResult] = useState<DualPathResult | null>(null);

  // 状态被外部改动（编辑状态表、请求/释放、导入、重置、恢复快照）后，
  // 旧对比结果连同其中的状态快照一起失效，避免「应用路径 A」把过期快照写回状态表。
  useEffect(() => {
    setResult(null);
  }, [state]);

  const preset = useMemo(() => findPreset(state), [state]);
  const procIdx = Math.max(0, state.processes.indexOf(processId));
  const procNeed = state.max[procIdx]?.map((m, j) => m - state.allocation[procIdx][j]) ?? [];
  const empty = isZeroVector(vector);

  const runCompare = (targetPid = processId, targetVec = vector) => {
    if (isZeroVector(targetVec)) return;
    setResult(simulateDualPath(state, targetPid, targetVec));
  };

  const applyPreset = () => {
    if (!preset) return;
    setProcessId(preset.processId);
    setVector([...preset.vector]);
    setResult(simulateDualPath(state, preset.processId, preset.vector));
  };

  return (
    <div className="op-body" role="tabpanel">
      <div className="context-bar">
        <span>
          {processId} 尚需 <strong className="mono">{fmt(procNeed)}</strong>
        </span>
        <span className="context-sep">·</span>
        <span>
          当前可用 <strong className="mono">{fmt(state.available)}</strong>
        </span>
        {preset && (
          <button type="button" className="link-btn" onClick={applyPreset}>
            {preset.label}
          </button>
        )}
      </div>

      <div className="form-row">
        <label className="field">
          进程
          <select
            value={processId}
            onChange={(event) => {
              setProcessId(event.target.value);
              setResult(null);
            }}
          >
            {state.processes.map((process) => (
              <option key={process} value={process}>
                {process}
              </option>
            ))}
          </select>
        </label>
        <div className="vector-input">
          {state.resources.map((resource, j) => (
            <label key={resource}>
              <span>{resource}</span>
              <NumberInput
                value={vector[j] ?? 0}
                min={0}
                ariaLabel={`对比请求 ${resource}`}
                onCommit={(raw) => {
                  const next = [...vector];
                  next[j] = Math.max(0, raw);
                  setVector(next);
                  setResult(null);
                }}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="op-actions">
        <button type="button" className="primary" onClick={() => runCompare()} disabled={empty}>
          开始双路径对比
        </button>
        {empty && <span className="hint-inline">输入请求或点击右上角推荐对照</span>}
      </div>

      {result && (
        <div className="dual-result">
          <div className="dual-grid">
            {/* 路径 A：直接分配 */}
            <div className="path-card">
              <div className="path-head">
                <strong>路径 A · 直接分配</strong>
                <span className="path-sub">不做安全性检查</span>
              </div>
              <ul className="path-steps">
                {result.direct.steps.map((step, idx) => (
                  <li key={idx} className={`pstep pstep-${step.status}`}>
                    <span className="pstep-icon">{STEP_ICON[step.status]}</span>
                    <span>{step.text}</span>
                  </li>
                ))}
              </ul>
              <div className="path-badges">
                <span
                  className={`badge ${
                    result.direct.safety.safe ? "badge-safe" : "badge-unsafe"
                  }`}
                >
                  {result.direct.safety.safe ? "安全" : "不安全"}
                </span>
                <span
                  className={`badge ${
                    result.direct.deadlock.deadlocked ? "badge-deadlock" : "badge-safe"
                  }`}
                >
                  {result.direct.deadlock.deadlocked ? "已死锁" : "未死锁"}
                </span>
              </div>
            </div>

            {/* 路径 B：银行家算法 */}
            <div className="path-card path-card-banker">
              <div className="path-head">
                <strong>路径 B · 银行家算法</strong>
                <span className="path-sub">试分配 + 安全性检查</span>
              </div>
              <ul className="path-steps">
                {result.banker.steps.map((step, idx) => (
                  <li key={idx} className={`pstep pstep-${step.status}`}>
                    <span className="pstep-icon">{STEP_ICON[step.status]}</span>
                    <span>{step.text}</span>
                  </li>
                ))}
              </ul>
              <div className="path-badges">
                <span
                  className={`badge ${
                    result.banker.afterSafety.safe ? "badge-safe" : "badge-unsafe"
                  }`}
                >
                  {result.banker.afterSafety.safe ? "安全" : "不安全"}
                </span>
                <span
                  className={`badge ${
                    result.banker.afterDeadlock.deadlocked ? "badge-deadlock" : "badge-safe"
                  }`}
                >
                  {result.banker.afterDeadlock.deadlocked ? "已死锁" : "未死锁"}
                </span>
              </div>
            </div>
          </div>

          <div className="dual-conclusion">
            <p>{result.conclusion}</p>
            {result.direct.applied && (
              <button
                type="button"
                className="ghost btn-sm"
                onClick={() => {
                  onApplyDirect(
                    result.direct.after,
                    `直接分配：${result.processId} 请求 ${fmt(result.vector)}（跳过安全性检查）`,
                  );
                  setResult(null);
                }}
              >
                将路径 A（直接分配后状态）应用到左侧状态表
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
