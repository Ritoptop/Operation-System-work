import { useEffect, useState } from "react";

export interface NumberInputProps {
  value: number;
  min?: number;
  max?: number;
  ariaLabel: string;
  title?: string;
  className?: string;
  onCommit: (raw: number) => void;
}

/**
 * 数字输入框：
 * - 允许完整删除 0（输入框可暂时为空，避免出现 "03"、"05"）；
 * - 若直接输入前导零（如 "03"），自动规整为 "3"；
 * - 输入为空时失焦自动置 0（由父组件按业务下限约束）。
 */
export function NumberInput({
  value,
  min = 0,
  max,
  ariaLabel,
  title,
  className,
  onCommit,
}: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    setDraft(null);
  }, [value]);

  const text = draft !== null ? draft : String(value);

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={1}
      value={text}
      aria-label={ariaLabel}
      title={title}
      className={className}
      onChange={(event) => {
        const rawText = event.target.value;
        if (rawText.trim() === "") {
          setDraft("");
          return;
        }
        const parsed = Number(rawText);
        if (!Number.isFinite(parsed)) {
          setDraft(rawText);
          return;
        }
        const intVal = Math.trunc(parsed);
        const normalized = String(intVal);
        setDraft(normalized);
        onCommit(intVal);
      }}
      onBlur={() => {
        if (draft !== null && draft.trim() === "") {
          onCommit(0);
        }
        setDraft(null);
      }}
    />
  );
}
