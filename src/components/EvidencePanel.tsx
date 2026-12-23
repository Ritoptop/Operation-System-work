import { useState } from "react";
import type { OperationKind, OperationRecord } from "../core/evidence";

interface EvidencePanelProps {
  history: OperationRecord[];
  disabled: boolean;
  onExport: () => void;
  onCopy: () => Promise<boolean>;
  onRestore: (record: OperationRecord) => void;
}

const KIND_ZH: Record<OperationKind, string> = {
  load: "载入情景",
  edit: "修改状态",
  request: "发起请求",
  release: "释放资源",
  reset: "恢复初始",
};

const REJECT_ZH: Record<string, string> = {
  ILLEGAL_INPUT: "输入非法",
  EXCEEDS_NEED: "超过尚需量",
  EXCEEDS_AVAILABLE: "超过可用量",
  UNSAFE_AFTER_TRIAL: "试分配后不安全",
};

function resultText(record: OperationRecord): string {
  if (record.accepted === undefined) return "—";
  if (record.accepted) return "✓ 接受";
  if (record.code) {
    const label = REJECT_ZH[record.code];
    return label ? `✕ 拒绝 · ${label} (${record.code})` : `✕ 拒绝 · ${record.code}`;
  }
  return "✕ 拒绝";
}

export function EvidencePanel({
  history,
  disabled,
  onExport,
  onCopy,
  onRestore,
}: EvidencePanelProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [newestFirst, setNewestFirst] = useState(true);

  const copy = async () => {
    const ok = await onCopy();
    setFeedback(ok ? "已复制 Markdown 摘要到剪贴板" : "复制失败，请改用导出 JSON");
    window.setTimeout(() => setFeedback(null), 2600);
  };

  const rows = newestFirst ? [...history].reverse() : history;
  const latestIndex = history.length > 0 ? history[history.length - 1].index : -1;

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>操作记录与证据导出</h2>
          <p className="muted">
            完整记录当前状态、安全性与死锁轨迹及全部操作快照；支持回退到任一历史快照或导出为报告附件。
          </p>
        </div>
        <div className="toolbar">
          {history.length > 1 && (
            <button
              type="button"
              className="ghost btn-sm"
              onClick={() => setNewestFirst((prev) => !prev)}
            >
              {newestFirst ? "最新在前 ↓" : "按时间正序 ↑"}
            </button>
          )}
          <button type="button" className="ghost btn-sm" onClick={copy} disabled={disabled}>
            复制 Markdown 摘要
          </button>
          <button type="button" className="primary btn-sm" onClick={onExport} disabled={disabled}>
            导出证据 JSON
          </button>
        </div>
      </div>

      {feedback && <p className="note feedback">{feedback}</p>}

      <div className="table-wrap history-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">#</th>
              <th>时间</th>
              <th>操作</th>
              <th>结果</th>
              <th>说明</th>
              <th className="num">快照</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="muted">
                  暂无操作记录
                </td>
              </tr>
            ) : (
              rows.map((record) => {
                const isLatest = record.index === latestIndex;
                return (
                  <tr key={`${record.index}-${record.at}`}>
                    <td className="mono num">{record.index}</td>
                    <td className="mono">
                      {new Date(record.at).toLocaleTimeString("zh-CN", { hour12: false })}
                    </td>
                    <td>
                      <span className={`kind-tag kind-${record.kind}`}>
                        {KIND_ZH[record.kind] ?? record.kind}
                      </span>
                    </td>
                    <td
                      className={
                        record.accepted === true
                          ? "result-ok"
                          : record.accepted === false
                            ? "result-reject"
                            : undefined
                      }
                    >
                      {resultText(record)}
                    </td>
                    <td className="wrap">{record.message ?? record.summary}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="ghost btn-xs"
                        disabled={isLatest}
                        title={isLatest ? "当前即为此状态" : `恢复到记录 #${record.index} 时的系统状态`}
                        onClick={() => onRestore(record)}
                      >
                        {isLatest ? "当前" : "恢复"}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <p className="note">
        导出文件与页面当前状态一致；点击历史行右侧「恢复」可一键回退到对应时刻的系统状态。
      </p>
    </section>
  );
}
