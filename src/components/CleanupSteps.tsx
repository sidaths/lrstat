import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { FieldCleanupRules } from '../types/photo';

export type ReviewStep = keyof FieldCleanupRules | 'database';
export type ReviewStage = { id: ReviewStep; name: string; help: string };
export type StepResult = { text: string; status?: 'Changed' | 'Overridden' };

export interface ReviewEditors {
  regexes: (highlightId?: string) => ReactNode;
  aliases: (highlightId?: string) => ReactNode;
  postRegexes: ReactNode;
}

export interface RowActions {
  editing: boolean;
  disabled: boolean;
  open: boolean;
  toggle: () => void;
  inspect: (step: ReviewStep) => void;
  rename: () => void;
}

export function useRevealRule(step: ReviewStep, inspected?: object) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Reveal a matching rule inside its own scroll area. Keep keyboard focus
    // on the step so further Tab presses stay in the panel.
    panel.current?.querySelector('.camera-match')?.scrollIntoView({ block: 'nearest' });
  }, [step, inspected]);
  return panel;
}

export function StepCards({ stages, label, result, open }: {
  stages: readonly ReviewStage[]; label: string;
  result: (step: ReviewStep) => StepResult; open: (step: ReviewStep) => void;
}) {
  return <ol className="camera-steps" aria-label={label}>
    {stages.map(({ id, name }, i) => {
      const { text, status } = result(id);
      return <li key={id}>
        <button type="button" data-effect={status} onClick={() => open(id)}>
          <span className="camera-step-heading">
            <span>{i + 1}. {name} <ArrowUpRight size={13} aria-hidden="true" /></span>
            {status && <b>{status}</b>}
          </span>
          <strong>{text}</strong>
        </button>
      </li>;
    })}
  </ol>;
}

export function RuleSteps({ stages, label, step, inspected, rules, select }: {
  stages: readonly ReviewStage[]; label: string; step: ReviewStep; inspected: boolean;
  rules: FieldCleanupRules; select: (step: ReviewStep) => void;
}) {
  return <div className="camera-steps" role="group" aria-label={label}>
    {stages.map(({ id, name }, i) => <button key={id} type="button" aria-pressed={step === id}
      autoFocus={inspected && step === id} onClick={() => select(id)}>
      <span>{i + 1}. {name}</span>
      <small>{id === 'database' ? 'Automatic' : `${rules[id]?.filter(r => r.enabled).length ?? 0} enabled`}</small>
    </button>)}
  </div>;
}
