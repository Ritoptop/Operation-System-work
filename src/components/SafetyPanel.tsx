import { useEffect, useState } from "react";
import type { SafetyResult, SystemState } from "../core/types";

interface SafetyPanelProps {
  state: SystemState;
  result: SafetyResult;
}

function addVectors(left: number[], right: number[]): number[] {
  return left.map((value, idx) => value + (right[idx] ?? 0));
}

export function SafetyPanel({ state, result }: SafetyPanelProps) {
  const [stepMode, setStepMode] = useState(false);
  const [cursor, setCursor] = useState(1);

  const totalSteps = result.steps.length;

  useEffect(() => {
    setCursor(1);
    if (totalSteps <= 1) setStepMode(false);
  }, [result, totalSteps]);

  const visibleSteps = stepMode ? result.steps.slice(0, cursor) : result.steps;

  // 计算每一步的回收 allocation 与推进后 work（不修改核心算法输出）
  const enriched = visibleSteps.map((step) => {
    const procIdx = step.chosen ? state.processes.indexOf(step.chosen) : -1;
    const alloc = procIdx >= 0 ? state.allocation[procIdx] : null;
    const workAfter = alloc ? addVectors(step.work, alloc) : step.work;
    return { step, alloc, workAfter };
  });

  // 计算全流程最终 work，用于终值守恒核对
  const finalWork = (() => {
    const last = result.steps[result.steps.length - 1];
    if (!last) return state.available;
    const procIdx = last.chosen ? state.processes.indexOf(last.chosen) : -1;
    return procIdx >= 0 ? addVectors(last.work, state.allocation[procIdx]) : last.work;
  })();

  const matchesTotal =
    result.safe &&
    finalWork.length === state.total.length &&
    finalWork.every((v, idx) => v === state.total[idx]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>安全性检查（最大需求 Max 假设）</h2>
          <p className="muted">
            work 从当前可用量出发，每轮选编号最小且满足「尚需 ≤ work」的进程，完成后回收其已持有量。
          </p>
        </div>
        <div className="panel-tools">
          {totalSteps > 1 && (
            <button
              type="button"
              className={`ghost btn-sm${stepMode ? " compare-toggle active" : ""}`}
              onClick={() => {
                setStepMode((prev) => !prev);
                setCursor(1);
              }}
            >
              {stepMode ? "显示全部步骤" : "逐步演播"}
            </button>
          )}
          <span className={`badge ${result.safe ? "badge-safe" : "badge-unsafe"}`}>
            {result.safe ? "✓ 安全" : "▲ 不安全"}
          </span>
        </div>
      </div>

      {result.safe ? (
        <p className="result-line">
          安全序列：<strong className="mono">{result.sequence.join(" → ")}</strong>
        </p>
      ) : (
        <p className="result-line reject-text">{result.stopReason}</p>
      )}

      {stepMode && totalSteps > 1 && (
        <div className="playback-bar" role="region" aria-label="安全性逐步演播控制">
          <span className="playback-info">
            演播进度：第 <strong>{cursor}</strong> / {totalSteps} 步
          </span>
          <div className="playback-btns">
            <button
              type="button"
              className="ghost btn-sm"
              disabled={cursor <= 1}
              onClick={() => setCursor((v) => Math.max(1, v - 1))}
            >
              ← 上一步
            </button>
            <button
              type="button"
              className="primary btn-sm"
              disabled={cursor >= totalSteps}
              onClick={() => setCursor((v) => Math.min(totalSteps, v + 1))}
            >
              下一步 →
            </button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="steps">
          <thead>
            <tr>
              <th className="num">步</th>
              <th className="num">work（前）</th>
              <th>候选</th>
              <th>选中</th>
              <th className="num">回收持有</th>
              <th className="num">work（后）</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {enriched.map(({ step, alloc, workAfter }, idx) => {
              const isCurrent = stepMode && idx === enriched.length - 1;
              const isStop = step.chosen === null;
              const rowClass = [
                isCurrent ? "step-row-active" : "",
                isStop ? "step-row-stop" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <tr key={step.index} className={rowClass || undefined}>
                  <td className="mono num">{step.index + 1}</td>
                  <td className="mono num">[{step.work.join(", ")}]</td>
                  <td className="mono">{step.candidates.join(", ") || "—"}</td>
                  <td className="mono">
                    {step.chosen ? <strong>{step.chosen}</strong> : "—"}
                  </td>
                  <td className="mono num">{alloc ? `+ [${alloc.join(", ")}]` : "—"}</td>
                  <td className="mono num">[{workAfter.join(", ")}]</td>
                  <td className="wrap">{step.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {matchesTotal && (!stepMode || cursor === totalSteps) && (
        <div className="conservation-ok">
          ✓ 终值守恒核对通过：最终 work <span className="mono">[{finalWork.join(", ")}]</span> ===
          资源总量 total <span className="mono">[{state.total.join(", ")}]</span>
        </div>
      )}
    </section>
  );
}
