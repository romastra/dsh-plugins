// Draft carry-over helpers for moving a composer draft to another session.

export function draftPlan(shell) {
  let snapshot;
  if (shell?.draftSnapshot && typeof shell.draftSnapshot.text === 'string') {
    snapshot = shell.draftSnapshot;
  } else {
    let draftText = '';
    try {
      draftText = shell?.state?.getSnapshot()?.draft || '';
    } catch {
      draftText = '';
    }
    snapshot = { text: draftText };
  }

  let attachmentIds = [];
  try {
    const current = shell?.state?.getSnapshot();
    if (Array.isArray(current?.attachmentIds)) attachmentIds = [...current.attachmentIds];
  } catch {
    attachmentIds = [];
  }

  return { snapshot, attachmentIds };
}

export function moveSteps() {
  return Object.freeze([
    'create-session',
    'retain',
    'settle-preset',
    'apply-permission',
    'apply-model',
    'set-draft',
    'add-attachments',
    'rebind-files',
    'wait-uploads',
    'clear-old',
    'navigate',
    'send',
  ]);
}

export function rollbackSteps() {
  return Object.freeze(['clear-new-draft', 'remove-new-attachments', 'rebind-old-files']);
}
