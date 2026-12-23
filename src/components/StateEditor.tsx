import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ChangeEvent } from "react";
import { cloneState } from "../core/state";
import { validateState } from "../core/validate";
import type { SystemState } from "../core/types";
import { NumberInput } from "./NumberInput";

export type EditCause = "total" | "allocation" | "max" | "request" | "structure" | "import";

interface StateEditorProps {
  state: SystemState;
  onChange: (next: SystemState, cause: EditCause, detail?: string) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function withDerivedAvailable(state: SystemState): SystemState {
  const next = cloneState(state);
  next.available = next.resources.map(
    (_, j) => next.total[j] - next.allocation.reduce((sum, row) => sum + row[j], 0),
  );
  return next;
}

function extractState(value: unknown): SystemState {
  if (typeof value !== "object" || value === null) {
    throw new Error("JSON 根节点必须是对象");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.state === "object" && record.state !== null) {
    return record.state as SystemState;
  }
  return value as SystemState;
}

function isZeroVector(vector: number[]): boolean {
  return vector.every((value) => value === 0);
}

export function StateEditor({ state, onChange }: StateEditorProps) {
  const [importError, setImportError] = useState<string | null>(null);
  const [clampHint, setClampHint] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const showClampHint = (message: string) => {
    setClampHint(message);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setClampHint(null), 3600);
  };

  const allocated = state.resources.map((_, j) =>
    state.allocation.reduce((sum, row) => sum + row[j], 0),
  );

  const vecGridStyle = {
    "--cols": state.resources.length,
  } as CSSProperties;

  const updateTotal = (j: number, raw: number) => {
    const resource = state.resources[j];
    const minTotal = allocated[j];
    const value = Math.max(raw, minTotal);
    if (value !== raw) {
      showClampHint(`已自动约束为 ${value}：资源 ${resource} 总量不能小于已分配总和 ${minTotal}`);
    }
    const next = cloneState(state);
    next.total[j] = value;
    onChange(withDerivedAvailable(next), "total", `修改资源 ${resource} 总量为 ${value}`);
  };

  const updateAllocation = (i: number, j: number, raw: number) => {
    const process = state.processes[i];
    const resource = state.resources[j];
    const others = state.allocation.reduce((sum, row, k) => (k === i ? sum : sum + row[j]), 0);
    const maxByTotal = state.total[j] - others;
    const upper = Math.max(0, Math.min(state.max[i][j], maxByTotal));
    const value = clamp(raw, 0, upper);
    if (value !== raw) {
      showClampHint(
        raw < 0
          ? `已自动约束为 0：资源数量不能为负数`
          : `已自动约束为 ${value}：${process} 的 ${resource} 已持有不能超过最大需求(${state.max[i][j]})或可分配上限(${maxByTotal})`,
      );
    }
    const next = cloneState(state);
    next.allocation[i][j] = value;
    const request = next.requests[i];
    if (request) request[j] = Math.min(request[j], next.max[i][j] - value);
    onChange(withDerivedAvailable(next), "allocation", `修改 ${process} 的 ${resource} 已持有为 ${value}`);
  };

  const updateMax = (i: number, j: number, raw: number) => {
    const process = state.processes[i];
    const resource = state.resources[j];
    const minMax = state.allocation[i][j];
    const value = Math.max(raw, minMax);
    if (value !== raw) {
      showClampHint(`已自动约束为 ${value}：${process} 的 ${resource} 最大需求不能小于已持有量 ${minMax}`);
    }
    const next = cloneState(state);
    next.max[i][j] = value;
    const request = next.requests[i];
    if (request) request[j] = Math.min(request[j], next.max[i][j] - next.allocation[i][j]);
    onChange(next, "max", `修改 ${process} 的 ${resource} 最大需求为 ${value}`);
  };

  const toggleWaiting = (i: number, checked: boolean) => {
    const process = state.processes[i];
    const next = cloneState(state);
    next.requests[i] = checked ? state.resources.map(() => 0) : null;
    onChange(next, "request", checked ? `开启 ${process} 的眼下等待` : `清除 ${process} 的眼下等待`);
  };

  const updateRequest = (i: number, j: number, raw: number) => {
    const process = state.processes[i];
    const resource = state.resources[j];
    const need = state.max[i][j] - state.allocation[i][j];
    const value = clamp(raw, 0, need);
    if (value !== raw) {
      showClampHint(
        raw < 0
          ? `已自动约束为 0：等待数量不能为负数`
          : `已自动约束为 ${value}：${process} 的 ${resource} 等待量不能超过尚需量 ${need}`,
      );
    }
    const next = cloneState(state);
    const row = next.requests[i] ?? state.resources.map(() => 0);
    row[j] = value;
    next.requests[i] = row;
    onChange(next, "request", `修改 ${process} 的 ${resource} 眼下等待为 ${value}`);
  };

  const addProcess = () => {
    if (state.processes.length >= 4) return;
    let index = 0;
    while (state.processes.includes(`P${index}`)) index += 1;
    const next = cloneState(state);
    const newId = `P${index}`;
    next.processes.push(newId);
    next.allocation.push(state.resources.map(() => 0));
    next.max.push(state.resources.map(() => 0));
    next.requests.push(null);
    onChange(next, "structure", `添加进程 ${newId}`);
  };

  const removeProcess = (i: number) => {
    if (state.processes.length <= 1) return;
    const removed = state.processes[i];
    const next = cloneState(state);
    next.processes.splice(i, 1);
    next.allocation.splice(i, 1);
    next.max.splice(i, 1);
    next.requests.splice(i, 1);
    onChange(withDerivedAvailable(next), "structure", `移除进程 ${removed}`);
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const candidate = extractState(parsed);
      if (typeof candidate.id !== "string" || candidate.id.length === 0) {
        candidate.id = "custom";
      }
      const errors = validateState(candidate);
      if (errors.length > 0) {
        setImportError(errors.join("；"));
        return;
      }
      setImportError(null);
      onChange(candidate, "import", `导入状态文件 ${file.name}`);
    } catch (error) {
      setImportError(
        error instanceof SyntaxError
          ? "文件不是合法的 JSON。"
          : "文件内容不符合状态结构，请使用本平台导出的状态 JSON。",
      );
    }
  };

  const exportState = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${state.id || "state"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="card state-card">
      <div className="card-head compact-head">
        <div>
          <h2>系统状态</h2>
          <p className="subnote">点击数字直接修改，可用量自动重算</p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="ghost btn-sm"
            onClick={addProcess}
            disabled={state.processes.length >= 4}
            title={state.processes.length >= 4 ? "模型上限：最多 4 个进程" : "新增一个进程"}
          >
            + 添加进程
          </button>
          <label className="ghost btn-sm file-label" title="导入自定义状态 JSON">
            导入
            <input type="file" accept="application/json" onChange={handleImport} />
          </label>
          <button type="button" className="ghost btn-sm" onClick={exportState} title="导出当前状态 JSON">
            导出状态
          </button>
        </div>
      </div>

      {/* 1 行资源库存条：替代原本占屏的独立资源表 */}
      <div className="stock-strip" aria-label="资源库存">
        <span className="stock-strip-label">资源库存</span>
        <div className="stock-pills">
          {state.resources.map((resource, j) => (
            <div
              className="stock-pill"
              key={resource}
              title={`资源 ${resource}：可用 ${state.available[j]} + 已分 ${allocated[j]} = 总量 ${state.total[j]}`}
            >
              <span className="stock-res">{resource}</span>
              <span className="stock-avail mono">
                剩 <strong>{state.available[j]}</strong>
              </span>
              <span className="stock-sep">/</span>
              <span className="stock-total-wrap">
                共
                <NumberInput
                  value={state.total[j]}
                  min={allocated[j]}
                  ariaLabel={`${resource} 总量`}
                  title={`点击修改资源 ${resource} 总量（下限 ${allocated[j]}）`}
                  className="cell-input stock-input"
                  onCommit={(raw) => updateTotal(j, raw)}
                />
              </span>
              <span className="stock-alloc mono">已分 {allocated[j]}</span>
            </div>
          ))}
        </div>
      </div>

      {importError && (
        <div className="banner" role="alert">
          <strong>导入失败：</strong>
          <span>{importError}</span>
        </div>
      )}

      {clampHint && (
        <div className="clamp-toast" role="status">
          {clampHint}
        </div>
      )}

      <div className="table-wrap matrix-wrap">
        <table className="matrix-table">
          <thead>
            <tr>
              <th className="col-proc">进程</th>
              <th>
                <div className="col-title">已持有</div>
                <div className="vec-head" style={vecGridStyle}>
                  {state.resources.map((r) => (
                    <span key={r}>{r}</span>
                  ))}
                </div>
              </th>
              <th>
                <div className="col-title">最大需求</div>
                <div className="vec-head" style={vecGridStyle}>
                  {state.resources.map((r) => (
                    <span key={r}>{r}</span>
                  ))}
                </div>
              </th>
              <th>
                <div className="col-title">尚需</div>
                <div className="vec-head" style={vecGridStyle}>
                  {state.resources.map((r) => (
                    <span key={r}>{r}</span>
                  ))}
                </div>
              </th>
              <th>
                <div className="col-title">眼下等待</div>
                <div className="vec-head vec-head-wait" style={vecGridStyle}>
                  {state.resources.map((r) => (
                    <span key={r}>{r}</span>
                  ))}
                </div>
              </th>
              <th className="col-action" aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {state.processes.map((process, i) => {
              const needRow = state.max[i].map((value, j) => value - state.allocation[i][j]);
              const runnableNow = needRow.every((value, j) => value <= state.available[j]);
              const waitRow = state.requests[i];
              const zeroWait = waitRow !== null && isZeroVector(waitRow);

              return (
                <tr key={process}>
                  <th scope="row" className="col-proc">
                    <span className="proc-cell">
                      <span
                        className={`proc-dot ${runnableNow ? "proc-dot-ready" : "proc-dot-wait"}`}
                        title={
                          runnableNow
                            ? `${process} 尚需 ≤ 当前可用量，安全性检查首轮可推进`
                            : `${process} 尚需超过当前可用量，首轮暂不能推进`
                        }
                      />
                      <span className="mono">{process}</span>
                    </span>
                  </th>
                  <td>
                    <div className="vec-grid" style={vecGridStyle}>
                      {state.resources.map((resource, j) => {
                        const others = state.allocation.reduce(
                          (sum, row, k) => (k === i ? sum : sum + row[j]),
                          0,
                        );
                        const upper = Math.max(0, Math.min(state.max[i][j], state.total[j] - others));
                        return (
                          <NumberInput
                            key={resource}
                            value={state.allocation[i][j]}
                            min={0}
                            max={upper}
                            ariaLabel={`${process} 已持有 ${resource}`}
                            title={`${process} 已持有 ${resource}（范围 0–${upper}）`}
                            className="cell-input"
                            onCommit={(raw) => updateAllocation(i, j, raw)}
                          />
                        );
                      })}
                    </div>
                  </td>
                  <td>
                    <div className="vec-grid" style={vecGridStyle}>
                      {state.resources.map((resource, j) => (
                        <NumberInput
                          key={resource}
                          value={state.max[i][j]}
                          min={state.allocation[i][j]}
                          ariaLabel={`${process} 最大需求 ${resource}`}
                          title={`${process} 最大需求 ${resource}（下限 ${state.allocation[i][j]}）`}
                          className="cell-input cell-input-safety"
                          onCommit={(raw) => updateMax(i, j, raw)}
                        />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div
                      className={`vec-grid vec-need ${runnableNow ? "vec-need-ready" : ""}`}
                      style={vecGridStyle}
                      title="尚需 = 最大需求 − 已持有（自动计算）"
                    >
                      {needRow.map((value, j) => (
                        <span key={state.resources[j]} className="mono need-val">
                          {value}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="wait-cell">
                      <label className="check" title="勾选表示进程眼下正阻塞等待某项资源">
                        <input
                          type="checkbox"
                          checked={waitRow !== null}
                          onChange={(event) => toggleWaiting(i, event.target.checked)}
                        />
                        <span>{waitRow !== null ? "" : "无等待"}</span>
                      </label>
                      {waitRow !== null && (
                        <>
                          <div className="vec-grid" style={vecGridStyle}>
                            {state.resources.map((resource, j) => (
                              <NumberInput
                                key={resource}
                                value={waitRow[j] ?? 0}
                                min={0}
                                max={needRow[j]}
                                ariaLabel={`${process} 眼下等待 ${resource}`}
                                title={`${process} 眼下等待 ${resource}（范围 0–${needRow[j]}）`}
                                className="cell-input cell-input-deadlock"
                                onCommit={(raw) => updateRequest(i, j, raw)}
                              />
                            ))}
                          </div>
                          {zeroWait && (
                            <span
                              className="zero-wait-hint"
                              title="等待向量全为 0 等价于无阻塞，需填至少一项 > 0 才构成实际等待"
                            >
                              全0无阻塞
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="col-action">
                    <button
                      type="button"
                      className="icon-remove"
                      onClick={() => removeProcess(i)}
                      disabled={state.processes.length <= 1}
                      title={state.processes.length <= 1 ? "至少保留 1 个进程" : `移除 ${process}`}
                      aria-label={`移除 ${process}`}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="matrix-footnote">
        <span className="legend-inline">
          <span className="proc-dot proc-dot-ready" /> 尚需 ≤ 可用（安全检查首轮可选）
        </span>
        <span>可用 = 总量 − 已分配</span>
      </p>
    </section>
  );
}
