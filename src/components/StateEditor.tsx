import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { cloneState } from "../core/state";
import { validateState } from "../core/validate";
import type { SystemState } from "../core/types";

interface StateEditorProps {
  state: SystemState;
  dirty: boolean;
  onChange: (next: SystemState) => void;
  onReset: () => void;
}

interface NumberInputProps {
  value: number;
  min: number;
  ariaLabel: string;
  onCommit: (raw: number) => void;
}

/**
 * 数字输入框。状态没有采纳输入时（输入框被清空，或被上下限截断），
 * 继续显示用户输入的原文，失焦后再显示实际值；
 * 避免“先删后打”在删除的瞬间被下限值填充（如 5 → 删除 → 变成 1 → 再打 6 得到 16）。
 */
function NumberInput({ value, min, ariaLabel, onCommit }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // 状态值一旦变化（输入被采纳，或重置/切换案例等外部改动），就不再保留原文
  useEffect(() => setDraft(null), [value]);
  const text = draft !== null && Number(draft) !== value ? draft : value;

  return (
    <input
      type="number"
      min={min}
      step={1}
      value={text}
      aria-label={ariaLabel}
      onChange={(event) => {
        setDraft(event.target.value);
        const parsed = event.target.valueAsNumber;
        if (Number.isFinite(parsed)) onCommit(Math.trunc(parsed));
      }}
      onBlur={() => setDraft(null)}
    />
  );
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

export function StateEditor({ state, dirty, onChange, onReset }: StateEditorProps) {
  const [importError, setImportError] = useState<string | null>(null);
  const allocated = state.resources.map((_, j) =>
    state.allocation.reduce((sum, row) => sum + row[j], 0),
  );

  const updateTotal = (j: number, raw: number) => {
    const next = cloneState(state);
    next.total[j] = Math.max(raw, allocated[j]);
    onChange(withDerivedAvailable(next));
  };

  const updateAllocation = (i: number, j: number, raw: number) => {
    const others = state.allocation.reduce((sum, row, k) => (k === i ? sum : sum + row[j]), 0);
    const upper = Math.max(0, Math.min(state.max[i][j], state.total[j] - others));
    const value = clamp(raw, 0, upper);
    const next = cloneState(state);
    next.allocation[i][j] = value;
    const request = next.requests[i];
    if (request) request[j] = Math.min(request[j], next.max[i][j] - value);
    onChange(withDerivedAvailable(next));
  };

  const updateMax = (i: number, j: number, raw: number) => {
    const next = cloneState(state);
    next.max[i][j] = Math.max(raw, state.allocation[i][j]);
    const request = next.requests[i];
    if (request) request[j] = Math.min(request[j], next.max[i][j] - next.allocation[i][j]);
    onChange(next);
  };

  const toggleWaiting = (i: number, checked: boolean) => {
    const next = cloneState(state);
    next.requests[i] = checked ? state.resources.map(() => 0) : null;
    onChange(next);
  };

  const updateRequest = (i: number, j: number, raw: number) => {
    const need = state.max[i][j] - state.allocation[i][j];
    const next = cloneState(state);
    const row = next.requests[i] ?? state.resources.map(() => 0);
    row[j] = clamp(raw, 0, need);
    next.requests[i] = row;
    onChange(next);
  };

  const addProcess = () => {
    if (state.processes.length >= 4) return;
    let index = 0;
    while (state.processes.includes(`P${index}`)) index += 1;
    const next = cloneState(state);
    next.processes.push(`P${index}`);
    next.allocation.push(state.resources.map(() => 0));
    next.max.push(state.resources.map(() => 0));
    next.requests.push(null);
    onChange(next);
  };

  const removeProcess = (i: number) => {
    if (state.processes.length <= 1) return;
    const next = cloneState(state);
    next.processes.splice(i, 1);
    next.allocation.splice(i, 1);
    next.max.splice(i, 1);
    next.requests.splice(i, 1);
    onChange(withDerivedAvailable(next));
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
      onChange(candidate);
    } catch (error) {
      // 给用户看原因类型，不直接显示解析器或校验函数抛出的内部报错文字
      setImportError(
        error instanceof SyntaxError
          ? "文件不是合法的 JSON。"
          : "文件内容不符合状态结构，应与 cases/*.json 的格式一致。",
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
    <section className="card">
      <div className="card-head">
        <div>
          <h2>状态编辑</h2>
          <p className="muted">
            修改总量、当前分配、最大需求与等待向量；可用量按守恒自动计算，改动后实时复检。
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="ghost"
            onClick={addProcess}
            disabled={state.processes.length >= 4}
          >
            添加进程
          </button>
          <label className="ghost file-label">
            导入 JSON
            <input type="file" accept="application/json" onChange={handleImport} />
          </label>
          <button type="button" className="ghost" onClick={exportState}>
            导出 JSON
          </button>
          <button type="button" className="ghost" onClick={onReset} disabled={!dirty}>
            重置
          </button>
        </div>
      </div>

      {importError && (
        <div className="banner" role="alert">
          <strong>导入失败</strong>
          <p>{importError}</p>
        </div>
      )}

      <h3 className="subhead">资源表</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>资源</th>
              <th className="num">总量</th>
              <th className="num">已分配</th>
              <th className="num">可用（派生）</th>
            </tr>
          </thead>
          <tbody>
            {state.resources.map((resource, j) => (
              <tr key={resource}>
                <th scope="row">{resource}</th>
                <td className="num">
                  <NumberInput
                    value={state.total[j]}
                    min={allocated[j]}
                    ariaLabel={`${resource} 总量`}
                    onCommit={(raw) => updateTotal(j, raw)}
                  />
                </td>
                <td className="mono num">{allocated[j]}</td>
                <td className="mono num">{state.available[j]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="subhead">进程表</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>进程</th>
              <th>当前分配</th>
              <th>最大需求</th>
              <th>尚需（派生）</th>
              <th>当前等待</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {state.processes.map((process, i) => (
              <tr key={process}>
                <th scope="row">{process}</th>
                <td>
                  <div className="cell-vector">
                    {state.resources.map((resource, j) => (
                      <NumberInput
                        key={resource}
                        value={state.allocation[i][j]}
                        min={0}
                        ariaLabel={`${process} 分配 ${resource}`}
                        onCommit={(raw) => updateAllocation(i, j, raw)}
                      />
                    ))}
                  </div>
                </td>
                <td>
                  <div className="cell-vector">
                    {state.resources.map((resource, j) => (
                      <NumberInput
                        key={resource}
                        value={state.max[i][j]}
                        min={state.allocation[i][j]}
                        ariaLabel={`${process} 最大需求 ${resource}`}
                        onCommit={(raw) => updateMax(i, j, raw)}
                      />
                    ))}
                  </div>
                </td>
                <td className="mono num">
                  [{state.max[i].map((value, j) => value - state.allocation[i][j]).join(", ")}]
                </td>
                <td>
                  <div className="wait-cell">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={state.requests[i] !== null}
                        onChange={(event) => toggleWaiting(i, event.target.checked)}
                      />
                      等待
                    </label>
                    {state.requests[i] !== null && (
                      <div className="cell-vector">
                        {state.resources.map((resource, j) => (
                          <NumberInput
                            key={resource}
                            value={state.requests[i]?.[j] ?? 0}
                            min={0}
                            ariaLabel={`${process} 等待 ${resource}`}
                            onCommit={(raw) => updateRequest(i, j, raw)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </td>
                <td>
                  <button
                    type="button"
                    className="mini-danger"
                    onClick={() => removeProcess(i)}
                    disabled={state.processes.length <= 1}
                  >
                    移除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        可用 = 总量 − 已分配；分配不得超过最大需求；等待向量不得超过尚需量。
      </p>
    </section>
  );
}
