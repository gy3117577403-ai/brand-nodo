type Draft = { pending: () => boolean; save: () => Promise<boolean> };

const drafts = new Set<Draft>();

export function registerAccountSwitchDraft(draft: Draft) {
  drafts.add(draft);
  return () => { drafts.delete(draft); };
}

export function pendingAccountSwitchDrafts() {
  return [...drafts].filter(draft => draft.pending());
}
