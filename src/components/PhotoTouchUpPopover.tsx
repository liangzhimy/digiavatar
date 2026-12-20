import React, { useEffect, useRef, useState } from 'react';
import { IconClose, IconSparkles } from './Icons.js';

export const TOUCHUP_PRESET_CHIPS = [
  '神态更松弛自然',
  '光线更暖更有氛围',
  '手部动作更自然',
  '清理背景杂物路人',
  '强化真实胶片肤质',
  '镜头略拉远留白',
] as const;

export interface PhotoTouchUpPopoverProps {
  open: boolean;
  candidateLabel: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (instruction: string) => Promise<void>;
}

export const PhotoTouchUpPopover: React.FC<PhotoTouchUpPopoverProps> = ({
  open,
  candidateLabel,
  busy,
  onClose,
  onSubmit,
}) => {
  const [instruction, setInstruction] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  if (!open) return null;

  const trimmed = instruction.trim();

  const handleToggleChip = (chip: string) => {
    if (busy) return;
    setInstruction((prev) => {
      const parts = prev
        .split(/[，,；;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const exists = parts.includes(chip);
      const next = exists ? parts.filter((p) => p !== chip) : [...parts, chip];
      return next.join('，');
    });
    inputRef.current?.focus();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!trimmed || busy) return;
    await onSubmit(trimmed);
    setInstruction('');
  };

  return (
    <div className="ps-touchup-panel" data-testid="photo-touchup-popover">
      <div className="ps-touchup-head">
        <div className="ps-touchup-title-wrap">
          <span className="ps-touchup-title">
            <IconSparkles size={13} />
            一句话定向微调
          </span>
          <span className="ps-touchup-target" title={candidateLabel}>
            针对：{candidateLabel}
          </span>
          <span className="ps-touchup-quota-pill">保留原图 · 1 次额度</span>
        </div>
        <button
          type="button"
          className="ps-touchup-close"
          title="收起微调面板"
          aria-label="收起微调面板"
          disabled={busy}
          onClick={onClose}
        >
          <IconClose size={12} />
        </button>
      </div>

      <div className="ps-touchup-chips" role="list" aria-label="高频微调快捷胶囊">
        {TOUCHUP_PRESET_CHIPS.map((chip) => {
          const active = instruction.includes(chip);
          return (
            <button
              key={chip}
              type="button"
              className={`ps-touchup-chip ${active ? 'active' : ''}`}
              disabled={busy}
              onClick={() => handleToggleChip(chip)}
            >
              {chip}
            </button>
          );
        })}
      </div>

      <form className="ps-touchup-form" onSubmit={(e) => void handleSubmit(e)}>
        <input
          ref={inputRef}
          type="text"
          className="studio-input ps-touchup-input"
          value={instruction}
          maxLength={240}
          disabled={busy}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              if (!busy) onClose();
            }
          }}
          placeholder="输入一句话微调要求（中英文均可），例如：把桌上的纸巾去掉、笑得更自然一点、光线柔和偏暖…"
        />
        <button
          type="submit"
          className="btn-flat primary ps-touchup-submit"
          disabled={!trimmed || busy}
        >
          <IconSparkles size={13} />
          {busy ? '正在定向微调…' : '执行微调 · 1 次额度'}
        </button>
      </form>

      {busy && (
        <div className="ps-touchup-progress">
          <span className="ps-live-dot" />
          <span>正在按你的微调要求精准重绘，原图将完整保留在缩略条中，完成后支持分屏对比…</span>
        </div>
      )}
    </div>
  );
};
