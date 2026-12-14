import React from 'react';
import type { AvatarStageEntity } from '../types.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { IconCheck, IconPlus, IconSettings, IconSunMoon } from './Icons.js';
import { computeWizardProgress, type StageWizardStep } from './stageWizardUtils.js';

export interface StageWizardStepperProps {
  stages: AvatarStageEntity[];
  activeStage: AvatarStageEntity | null;
  currentStep: StageWizardStep;
  theme: 'atelier-light' | 'darkroom';
  onSelectStep: (step: StageWizardStep) => void;
  onSelectStage: (stageId: string) => void;
  onOpenCreateModal: () => void;
  onOpenAdvancedDrawer: () => void;
  onBackToSimple?: () => void;
  onToggleTheme: () => void;
}

export const StageWizardStepper: React.FC<StageWizardStepperProps> = ({
  stages,
  activeStage,
  currentStep,
  theme,
  onSelectStep,
  onSelectStage,
  onOpenCreateModal,
  onOpenAdvancedDrawer,
  onBackToSimple,
  onToggleTheme,
}) => {
  const progress = computeWizardProgress(activeStage);

  const step1Sub = activeStage
    ? `${activeStage.personaName} · ${progress.readyAnchors}/${progress.totalScenes}场景`
    : '选人物或克隆';
  const step2Sub = activeStage
    ? `${progress.readyClips}/${progress.totalClips} 已生成`
    : '配置动作与口播';
  const step3Sub = activeStage
    ? progress.step2Done
      ? '可实时开播'
      : '生成后开播'
    : '实演与导成片';

  const steps: Array<{
    step: StageWizardStep;
    label: string;
    sub: string;
    done: boolean;
    disabled: boolean;
  }> = [
    {
      step: 1,
      label: '新建/选主播',
      sub: step1Sub,
      done: progress.step1Done,
      disabled: false,
    },
    {
      step: 2,
      label: '配置动作',
      sub: step2Sub,
      done: progress.step2Done,
      disabled: !activeStage,
    },
    {
      step: 3,
      label: '开播与导出',
      sub: step3Sub,
      done: false,
      disabled: !activeStage,
    },
  ];

  return (
    <header className="stage-topbar vwb-topbar avs-topbar avs-wizard-topbar">
      {/* 左侧：返回极简生成 + 1 → 2 → 3 向导进度条 */}
      <nav className="avs-stepper" aria-label="数字主播台操作步骤">
        {onBackToSimple && (
          <button
            type="button"
            className="avs-back-simple-btn"
            onClick={onBackToSimple}
            title="返回极简模式（选择人物 + 模板 + 文案生成）"
            data-testid="back-to-simple-mode-btn"
          >
            ← 极简生成
          </button>
        )}
        {steps.map((item, idx) => {
          const isActive = currentStep === item.step;
          return (
            <React.Fragment key={item.step}>
              <button
                type="button"
                className={`avs-step-node ${isActive ? 'active' : ''} ${
                  item.done ? 'done' : ''
                } ${item.disabled ? 'disabled' : ''}`}
                disabled={item.disabled}
                aria-current={isActive ? 'step' : undefined}
                onClick={() => onSelectStep(item.step)}
              >
                <span className="avs-step-circle" aria-hidden="true">
                  {item.done && !isActive ? <IconCheck size={11} /> : item.step}
                </span>
                <span className="avs-step-text">
                  <strong className="avs-step-label">{item.label}</strong>
                  <span className="avs-step-sub" title={item.sub}>
                    {item.sub}
                  </span>
                </span>
              </button>
              {idx < steps.length - 1 && (
                <span className="avs-step-arrow" aria-hidden="true">
                  →
                </span>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* 右侧：仅保留 4 个高信噪比控件 */}
      <div className="stage-actions avs-wizard-actions">
        {stages.length > 0 && (
          <select
            className="avs-stage-switcher"
            value={activeStage?.id || ''}
            onChange={(e) => onSelectStage(e.target.value)}
            aria-label="切换数字主播台"
            title={activeStage?.name || '切换数字主播台'}
          >
            {stages.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          className="avs-topbar-create-btn"
          onClick={onOpenCreateModal}
          data-testid="wizard-new-stage-btn"
        >
          <IconPlus size={13} />
          <span>新建主播</span>
        </button>

        {activeStage && (
          <button
            type="button"
            className="avs-topbar-adv-btn"
            onClick={onOpenAdvancedDrawer}
            title="音色样本、OBS 推流、Webhook 鉴权、批量队列与清理等高级设置"
            data-testid="wizard-advanced-btn"
          >
            <IconSettings size={14} />
            <span>高级设置</span>
          </button>
        )}

        <div className="avs-topbar-util-group">
          <LanguageSwitcher />
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleTheme}
            title={theme === 'darkroom' ? '切换浅色画室' : '切换暗房模式'}
          >
            <IconSunMoon size={15} />
          </button>
        </div>
      </div>
    </header>
  );
};
