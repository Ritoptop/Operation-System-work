import { useEffect, useState } from "react";
import type { DeadlockResult, SystemState, WaitEdge } from "../core/types";

interface DeadlockPanelProps {
  state: SystemState;
  result: DeadlockResult;
}

interface Point {
  x: number;
  y: number;
}

function nodePositions(count: number): Point[] {
  if (count <= 1) return [{ x: 160, y: 98 }];
  if (count === 2) {
    return [
      { x: 86, y: 98 },
      { x: 234, y: 98 },
    ];
  }
  if (count === 3) {
    return [
      { x: 160, y: 38 },
      { x: 252, y: 152 },
      { x: 68, y: 152 },
    ];
  }
  return [
    { x: 86, y: 44 },
    { x: 234, y: 44 },
    { x: 234, y: 152 },
    { x: 86, y: 152 },
  ];
}

interface GroupedEdge {
  from: string;
  to: string;
  resources: string[];
}

function groupEdges(edges: WaitEdge[]): GroupedEdge[] {
  const map = new Map<string, GroupedEdge>();
  for (const edge of edges) {
    const key = `${edge.from}->${edge.to}`;
    const existing = map.get(key);
    if (existing) {
      if (!existing.resources.includes(edge.resource)) {
        existing.resources.push(edge.resource);
      }
    } else {
      map.set(key, { from: edge.from, to: edge.to, resources: [edge.resource] });
    }
  }
  return Array.from(map.values());
}

function WaitForGraph({ state, result }: { state: SystemState; result: DeadlockResult }) {
  const processes = state.processes;
  const positions = nodePositions(processes.length);
  const posById = new Map<string, Point>();
  processes.forEach((pid, idx) => {
    if (positions[idx]) posById.set(pid, positions[idx]);
  });

  const stuckSet = new Set(result.stuck);
  const grouped = groupEdges(result.waitEdges);
  const edgeKeys = new Set(grouped.map((e) => `${e.from}->${e.to}`));
  const radius = 21;

  return (
    <div className="wfg-box">
      <div className="wfg-head">
        <strong>进程等待图（WFG）</strong>
        <span className="wfg-legend">
          <span className="wfg-dot wfg-dot-ok" /> 可推进
          <span className="wfg-dot wfg-dot-stuck" /> 死锁阻塞
        </span>
      </div>
      <svg
        className="wfg-svg"
        viewBox="0 0 320 196"
        role="img"
        aria-label={
          grouped.length > 0
            ? `进程等待图：${grouped.map((e) => `${e.from} 等 ${e.to}(${e.resources.join("/")})`).join("，")}`
            : "进程等待图：当前无阻塞等待边"
        }
      >
        <defs>
          <marker
            id="wfg-arrow-red"
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="#b3261e" />
          </marker>
        </defs>

        {grouped.map((edge) => {
          const start = posById.get(edge.from);
          const end = posById.get(edge.to);
          if (!start || !end) return null;

          const dx = end.x - start.x;
          const dy = end.y - start.y;
          const dist = Math.hypot(dx, dy) || 1;
          const ux = dx / dist;
          const uy = dy / dist;

          // 存在双向边时稍微弯曲避免重叠
          const hasReverse = edgeKeys.has(`${edge.to}->${edge.from}`);
          const curveOffset = hasReverse ? 22 : 10;
          const nx = -uy;
          const ny = ux;

          const sx = start.x + ux * (radius + 2);
          const sy = start.y + uy * (radius + 2);
          const ex = end.x - ux * (radius + 4);
          const ey = end.y - uy * (radius + 4);

          const cx = (sx + ex) / 2 + nx * curveOffset;
          const cy = (sy + ey) / 2 + ny * curveOffset;

          // 二次贝塞尔曲线中点 (t = 0.5)
          const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
          const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
          const label = `等 ${edge.resources.join("/")}`;
          const pillW = Math.max(36, label.length * 9 + 10);

          return (
            <g key={`${edge.from}->${edge.to}`}>
              <path
                d={`M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`}
                fill="none"
                stroke="#b3261e"
                strokeWidth="2"
                markerEnd="url(#wfg-arrow-red)"
              />
              <rect
                x={mx - pillW / 2}
                y={my - 10}
                width={pillW}
                height={20}
                rx={10}
                fill="#ffffff"
                stroke="#f3c1bc"
                strokeWidth="1"
              />
              <text
                x={mx}
                y={my + 4}
                textAnchor="middle"
                fontSize="11"
                fontWeight="650"
                fill="#b3261e"
              >
                {label}
              </text>
            </g>
          );
        })}

        {processes.map((pid, idx) => {
          const pos = positions[idx];
          if (!pos) return null;
          const isStuck = stuckSet.has(pid);
          return (
            <g key={pid}>
              {isStuck && (
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={radius + 4}
                  fill="none"
                  stroke="#f3c1bc"
                  strokeWidth="2"
                  strokeDasharray="3 2"
                />
              )}
              <circle
                cx={pos.x}
                cy={pos.y}
                r={radius}
                fill={isStuck ? "#fdeceb" : "#e7f6ee"}
                stroke={isStuck ? "#b3261e" : "#11754c"}
                strokeWidth="2"
              />
              <text
                x={pos.x}
                y={pos.y + 4.5}
                textAnchor="middle"
                fontSize="13"
                fontWeight="700"
                fontFamily="JetBrains Mono, Consolas, monospace"
                fill={isStuck ? "#b3261e" : "#11754c"}
              >
                {pid}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="wfg-caption">
        {grouped.length > 0
          ? "多实例资源下等待环只是必要条件，最终以归约是否停滞为准。"
          : "当前无死锁等待边，全部进程均可完成归约。"}
      </p>
    </div>
  );
}

export function DeadlockPanel({ state, result }: DeadlockPanelProps) {
  const [stepMode, setStepMode] = useState(false);
  const [cursor, setCursor] = useState(1);

  const totalSteps = result.steps.length;

  useEffect(() => {
    setCursor(1);
    if (totalSteps <= 1) setStepMode(false);
  }, [result, totalSteps]);

  const visibleSteps = stepMode ? result.steps.slice(0, cursor) : result.steps;

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>实际死锁判定（当前等待归约）</h2>
          <p className="muted">
            只看眼下等待请求与已持有量，不使用 Max；归约停滞且仍有进程阻塞等待，才判定为死锁。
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
          <span className={`badge ${result.deadlocked ? "badge-deadlock" : "badge-safe"}`}>
            {result.deadlocked ? "✕ 实际死锁" : "✓ 未死锁"}
          </span>
        </div>
      </div>

      <p className="result-line">{result.reason}</p>

      <div className="deadlock-visual">
        <WaitForGraph state={state} result={result} />

        <div className="deadlock-meta">
          {result.stuck.length > 0 ? (
            <div className="edges-block">
              <p className="note meta-title">死锁阻塞进程（stuck）</p>
              <div className="chips">
                {result.stuck.map((processId) => (
                  <span className="chip chip-deadlock mono" key={processId}>
                    {processId}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="edges-block">
              <p className="note meta-title">归约推进顺序</p>
              <div className="chips">
                {result.reducible.map((processId) => (
                  <span className="chip chip-safe mono" key={processId}>
                    {processId}
                  </span>
                ))}
              </div>
            </div>
          )}

          {result.waitEdges.length > 0 && (
            <div className="edges-block">
              <p className="note meta-title">等待关系（等待者 → 持有者）</p>
              <div className="chips">
                {result.waitEdges.map((edge, index) => (
                  <span
                    className="chip chip-deadlock"
                    key={`${edge.from}-${edge.to}-${edge.resource}-${index}`}
                  >
                    {edge.from} → {edge.to}（等 {edge.resource}）
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {stepMode && totalSteps > 1 && (
        <div className="playback-bar" role="region" aria-label="死锁归约逐步演播控制">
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
              <th className="num">可用量（推进前）</th>
              <th>推进进程</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {visibleSteps.map((step, idx) => {
              const isCurrent = stepMode && idx === visibleSteps.length - 1;
              const isStop = step.runnable === null;
              const rowClass = [
                isCurrent ? "step-row-active" : "",
                isStop ? "step-row-stop" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <tr key={step.index} className={rowClass || undefined}>
                  <td className="mono num">{step.index + 1}</td>
                  <td className="mono num">[{step.available.join(", ")}]</td>
                  <td className="mono">
                    {step.runnable ? <strong>{step.runnable}</strong> : "—"}
                  </td>
                  <td className="wrap">{step.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
