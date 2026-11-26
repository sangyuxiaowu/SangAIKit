import { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Clock, HelpCircle, Send, X } from 'lucide-react';
import type { AskQuestionAnswer, AskQuestionItem, AskQuestionsRequest } from './askQuestions';

export interface AskQuestionsPanelProps {
  request: AskQuestionsRequest;
  english: boolean;
}

interface QuestionDraft {
  selected: string[];
  freeText: string;
}

function buildInitialDrafts(questions: AskQuestionItem[]): Record<number, QuestionDraft> {
  const drafts: Record<number, QuestionDraft> = {};
  questions.forEach((q, index) => {
    const recommended = (q.options || []).filter(opt => opt.recommended).map(opt => opt.label);
    const selected = q.multiSelect ? recommended : recommended.slice(0, 1);
    drafts[index] = { selected, freeText: '' };
  });
  return drafts;
}

function isQuestionAnswered(question: AskQuestionItem, draft: QuestionDraft | undefined): boolean {
  if (!draft) return false;
  if (draft.selected.length > 0) return true;
  return question.allowFreeformInput !== false && draft.freeText.trim().length > 0;
}

export default function AskQuestionsPanel({ request, english }: AskQuestionsPanelProps) {
  const { questions, timeoutSeconds = 0, lastActivityAt } = request;
  const [activeIndex, setActiveIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, QuestionDraft>>(() => buildInitialDrafts(questions));
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(() =>
    timeoutSeconds > 0 ? timeoutSeconds : null
  );

  useEffect(() => {
    if (timeoutSeconds <= 0) {
      setRemainingSeconds(null);
      return;
    }
    const anchor = lastActivityAt ?? Date.now();
    const updateRemaining = () => {
      const elapsed = Math.floor((Date.now() - anchor) / 1000);
      setRemainingSeconds(Math.max(0, timeoutSeconds - elapsed));
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [timeoutSeconds, lastActivityAt]);

  const notifyInteraction = () => {
    request.touch?.();
  };

  const label = (zh: string, en: string) => (english ? en : zh);
  const current = questions[activeIndex] ?? questions[0];
  const currentDraft = drafts[activeIndex] ?? { selected: [], freeText: '' };
  const isMultiQuestion = questions.length > 1;
  const currentAnswered = isQuestionAnswered(current, currentDraft);
  const allAnswered = questions.every((q, idx) => isQuestionAnswered(q, drafts[idx]));

  const updateDraft = (index: number, patch: Partial<QuestionDraft>) => {
    setDrafts(prev => ({
      ...prev,
      [index]: {
        selected: prev[index]?.selected ?? [],
        freeText: prev[index]?.freeText ?? '',
        ...patch
      }
    }));
  };

  const toggleOption = (optionLabel: string) => {
    notifyInteraction();
    if (current.multiSelect) {
      const exists = currentDraft.selected.includes(optionLabel);
      const nextSelected = exists
        ? currentDraft.selected.filter(item => item !== optionLabel)
        : [...currentDraft.selected, optionLabel];
      updateDraft(activeIndex, { selected: nextSelected });
      return;
    }
    updateDraft(activeIndex, { selected: [optionLabel], freeText: '' });
  };

  const handleFreeTextChange = (value: string) => {
    notifyInteraction();
    if (!current.multiSelect && current.options?.length && value.trim()) {
      updateDraft(activeIndex, { freeText: value, selected: [] });
      return;
    }
    updateDraft(activeIndex, { freeText: value });
  };

  const handleCancel = () => {
    request.resolve({ cancelled: true, answers: {} });
  };

  const handleSubmit = () => {
    const answers: Record<string, AskQuestionAnswer> = {};
    questions.forEach((q, idx) => {
      const draft = drafts[idx] ?? { selected: [], freeText: '' };
      const freeText = draft.freeText.trim();
      const answered = isQuestionAnswered(q, draft);
      answers[q.header] = {
        selected: draft.selected,
        ...(freeText ? { freeText } : {}),
        ...(!answered ? { skipped: true } : {})
      };
    });
    request.resolve({ cancelled: false, answers });
  };

  const handleNextOrSubmit = () => {
    notifyInteraction();
    if (activeIndex < questions.length - 1) {
      if (currentAnswered) setActiveIndex(prev => prev + 1);
      return;
    }
    if (allAnswered) handleSubmit();
  };

  return (
    <section
      className="cf-ai-ask"
      role="dialog"
      aria-modal="false"
      aria-label={label('助手提问', 'Assistant Questions')}
    >
      <div className="cf-ai-ask-header">
        <div className="cf-ai-ask-title">
          <HelpCircle size={14} className="cf-ai-ask-icon" />
          <span>{label('需要你的确认与补充', 'Questions for You')}</span>
          {isMultiQuestion && (
            <span className="cf-ai-ask-step">{`${activeIndex + 1} / ${questions.length}`}</span>
          )}
        </div>
        <div className="cf-ai-ask-header-right">
          {remainingSeconds !== null && (
            <span
              className={`cf-ai-ask-countdown${remainingSeconds <= 10 ? ' is-urgent' : ''}`}
              title={label('无交互超时倒计时', 'Inactivity timeout countdown')}
            >
              <Clock size={11} />
              <span>{`${remainingSeconds}s`}</span>
            </span>
          )}
          <button
            type="button"
            className="cf-ai-ask-close"
            onClick={handleCancel}
            title={label('取消提问', 'Cancel questions')}
            aria-label={label('取消提问', 'Cancel questions')}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {isMultiQuestion && (
        <div className="cf-ai-ask-tabs" role="tablist" aria-label={label('问题列表', 'Question list')}>
          {questions.map((q, idx) => {
            const answered = isQuestionAnswered(q, drafts[idx]);
            const isActive = idx === activeIndex;
            return (
              <button
                key={`${q.header}-${idx}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`cf-ai-ask-tab${isActive ? ' is-active' : ''}${answered ? ' is-answered' : ''}`}
                onClick={() => {
                  notifyInteraction();
                  setActiveIndex(idx);
                }}
              >
                {answered && <Check size={11} />}
                <span>{q.header}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="cf-ai-ask-body custom-scrollbar">
        {!isMultiQuestion && current.header && (
          <div className="cf-ai-ask-badge">{current.header}</div>
        )}
        <p className="cf-ai-ask-question">{current.question}</p>
        {current.message && <p className="cf-ai-ask-message">{current.message}</p>}

        {current.options && current.options.length > 0 && (
          <div
            className="cf-ai-ask-options"
            role={current.multiSelect ? 'group' : 'radiogroup'}
            aria-label={current.header}
          >
            {current.options.map(opt => {
              const isSelected = currentDraft.selected.includes(opt.label);
              return (
                <button
                  key={opt.label}
                  type="button"
                  role={current.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={isSelected}
                  className={`cf-ai-ask-option${isSelected ? ' is-selected' : ''}`}
                  onClick={() => toggleOption(opt.label)}
                >
                  <span className={`cf-ai-ask-indicator${current.multiSelect ? ' is-multi' : ''}`}>
                    {isSelected && <Check size={11} />}
                  </span>
                  <span className="cf-ai-ask-option-content">
                    <span className="cf-ai-ask-option-top">
                      <span className="cf-ai-ask-option-label">{opt.label}</span>
                      {opt.recommended && (
                        <span className="cf-ai-ask-recommended">
                          {label('推荐', 'Recommended')}
                        </span>
                      )}
                    </span>
                    {opt.description && (
                      <span className="cf-ai-ask-option-desc">{opt.description}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {current.allowFreeformInput !== false && (
          <div className="cf-ai-ask-freeform">
            {current.options && current.options.length > 0 ? (
              <input
                type="text"
                className="cf-ai-ask-input"
                value={currentDraft.freeText}
                onChange={event => handleFreeTextChange(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    handleNextOrSubmit();
                  }
                }}
                placeholder={
                  current.multiSelect
                    ? label('补充自定义回复（可选）...', 'Add custom reply (optional)...')
                    : label('或输入自定义回复...', 'Or type a custom reply...')
                }
                aria-label={label('自定义回复', 'Custom reply')}
              />
            ) : (
              <textarea
                rows={2}
                className="cf-ai-ask-textarea"
                value={currentDraft.freeText}
                onChange={event => handleFreeTextChange(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    handleNextOrSubmit();
                  }
                }}
                placeholder={label('请输入你的回复...', 'Type your reply...')}
                aria-label={label('自定义回复', 'Custom reply')}
              />
            )}
          </div>
        )}
      </div>

      <div className="cf-ai-ask-footer">
        <button type="button" className="cf-ai-ask-btn-secondary" onClick={handleCancel}>
          {label('取消', 'Cancel')}
        </button>
        <div className="cf-ai-ask-footer-right">
          {isMultiQuestion && activeIndex > 0 && (
            <button
              type="button"
              className="cf-ai-ask-btn-secondary"
              onClick={() => {
                notifyInteraction();
                setActiveIndex(prev => prev - 1);
              }}
            >
              <ChevronLeft size={13} />
              <span>{label('上一题', 'Back')}</span>
            </button>
          )}
          {isMultiQuestion && activeIndex < questions.length - 1 ? (
            <button
              type="button"
              className="cf-ai-ask-btn-primary"
              disabled={!currentAnswered}
              onClick={() => {
                notifyInteraction();
                setActiveIndex(prev => prev + 1);
              }}
            >
              <span>{label('下一题', 'Next')}</span>
              <ChevronRight size={13} />
            </button>
          ) : (
            <button
              type="button"
              className="cf-ai-ask-btn-primary"
              disabled={!allAnswered}
              onClick={handleSubmit}
            >
              <Send size={12} />
              <span>{label('提交回复', 'Submit')}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
