/**
 * Client half: mount the new-chat settings overlay, wrap the first submit of a
 * blank main session, and expose a read-only Inspect status.
 */
import { COPY } from './copy.js';
import { createSetupController } from './controller.js';
import {
  visibleRows, rowKeyForSelection, summaryOf, moveRow, childRow, parentRow,
} from './tree.js';
import { permissionLabelKey, permissionAccessLabelKey, presetLabelKey } from './fields.js';

const NS = 'local.session-dispatcher';
const CLIENT_VERSION = '1.0.1';

const CSS = `
.ncs-overlay{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.32);overflow:auto;zoom:var(--dsh-ui-zoom-inverse,1);box-sizing:border-box}
.ncs-dialog{box-sizing:border-box;display:flex;flex-direction:column;width:min(640px,calc((100vw - 40px) * var(--dsh-ui-zoom-inverse,1)));max-height:calc((100dvh - 40px) * var(--dsh-ui-zoom-inverse,1));border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 18px 48px rgba(0,0,0,.35));font:inherit;outline:none;zoom:var(--dsh-ui-zoom-factor,1)}
.sd-panel{margin-top:14px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1);display:grid;gap:10px}
.sd-panel-head{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}
.sd-check{display:flex;align-items:flex-start;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.sd-check input{margin:3px 0 0;flex:none}
.sd-hint{margin:2px 0 0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sd-warning{margin:0;padding:8px 10px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.sd-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.sd-row>*{min-width:0}
.sd-select{box-sizing:border-box;flex:1 1 180px;min-width:0;height:32px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.sd-input{box-sizing:border-box;flex:1 1 160px;min-width:0;height:32px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.sd-btn{height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}
.sd-btn:disabled{opacity:.5;cursor:default}
.sd-btn-primary{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground,#fff)}
.sd-tools{max-height:210px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:4px;overscroll-behavior:contain}
.sd-tool-row{display:flex;align-items:flex-start;gap:8px;padding:5px 7px;border-radius:6px;font-size:12px;line-height:17px;cursor:pointer}
.sd-tool-row:hover{background:var(--dsw-alias-bg-layer-2)}
.sd-tool-row input{margin:2px 0 0;flex:none}
.sd-tool-name{font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:12px;overflow-wrap:anywhere}
.sd-tool-desc{display:block;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-tool-missing{opacity:.65}
.sd-message{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.sd-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.sd-dock{display:inline-flex;align-items:center;flex:0 1 auto;min-width:30px;max-width:100%}
.sd-dock-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:0 1 auto;min-width:30px;max-width:100%;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;font-weight:500;cursor:pointer;white-space:nowrap;appearance:none;-webkit-appearance:none;box-shadow:none}
.sd-dock-btn:hover,.sd-dock-btn[aria-expanded='true']{background:var(--dsw-alias-interactive-bg-hover)}
.sd-dock-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sd-dock-glyph{flex:none;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center}
.sd-dock-glyph svg{display:block;width:14px;height:14px}
.sd-dock-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
@container (max-width: 460px){.sd-dock-label{display:none}}
.ncs-head{padding:20px 24px 12px}
.ncs-title{margin:0;font-size:18px;line-height:26px;font-weight:600}
.ncs-subtitle{margin:6px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.ncs-message{display:flex;align-items:baseline;gap:8px;margin-top:12px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:18px;min-width:0}
.ncs-message-label{flex:none;color:var(--dsw-alias-label-secondary)}
.ncs-message-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}
.ncs-badge{flex:none;padding:1px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;color:var(--dsw-alias-label-secondary)}
.ncs-body{padding:4px 24px 16px;overflow:auto;overscroll-behavior:contain}
.ncs-field{display:grid;grid-template-columns:140px minmax(0,1fr);gap:4px 16px;align-items:start;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.ncs-field:last-of-type{border-bottom:0}
.ncs-field-disabled{opacity:.6}
.ncs-field-label{padding-top:7px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.ncs-field-control{min-width:0}
.ncs-field-hint{grid-column:2;margin:2px 0 0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.ncs-field-error{grid-column:2;margin:2px 0 0;font-size:12px;line-height:17px;color:var(--dsw-alias-state-error-primary);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ncs-select,input.ncs-filter{box-sizing:border-box;width:100%;height:34px;padding:0 30px 0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;appearance:none;-webkit-appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--dsw-alias-label-secondary) 50%),linear-gradient(135deg,var(--dsw-alias-label-secondary) 50%,transparent 50%);background-position:calc(100% - 16px) 14px,calc(100% - 11px) 14px;background-size:5px 5px,5px 5px;background-repeat:no-repeat}
input.ncs-filter{padding:0 10px;background-image:none}
.ncs-select:focus-visible,input.ncs-filter:focus-visible,.ncs-btn:focus-visible,.ncs-link:focus-visible,.ncs-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ncs-select:disabled,input.ncs-filter:disabled{opacity:.55;cursor:default}
.ncs-risk{margin-top:6px;padding:10px 12px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.ncs-risk strong{display:block;color:var(--dsw-alias-label-primary);font-size:13px}
.ncs-risk p{margin:4px 0 8px}
.ncs-check{display:flex;align-items:flex-start;gap:8px;color:var(--dsw-alias-label-primary)}
.ncs-check input{margin:3px 0 0;flex:none}
.ncs-summary{display:flex;flex-wrap:wrap;gap:4px 14px;margin:2px 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.ncs-summary b{font-weight:500;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.ncs-summary-label{color:var(--dsw-alias-label-secondary)}
.ncs-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.ncs-section-head .ncs-field-label{padding-top:0}
.ncs-tree-tools{display:flex;align-items:center;gap:8px;margin-bottom:6px}
.ncs-tree-tools input{flex:1 1 auto}
.ncs-link{padding:0;border:0;background:none;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}
.ncs-link:disabled{opacity:.5;cursor:default}
.ncs-tree{max-height:250px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:4px;overscroll-behavior:contain}
.ncs-tree-empty{padding:12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.ncs-row{display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border-radius:6px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);cursor:pointer;user-select:none}
.ncs-row:hover{background:var(--dsw-alias-bg-layer-2)}
.ncs-row-selected{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.ncs-row-retained{opacity:.9}
.ncs-chevron{flex:none;width:14px;height:20px;color:var(--dsw-alias-label-secondary);text-align:center;font-size:14px;line-height:20px;cursor:pointer;transition:transform .12s ease}
.ncs-chevron-open{transform:rotate(90deg)}
.ncs-chevron-empty{visibility:hidden;cursor:default}
.ncs-row-main{min-width:0;flex:1 1 auto;display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.ncs-row-name{overflow-wrap:anywhere}
.ncs-row-meta{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.ncs-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);margin-top:7px}
.ncs-radio{flex:none;width:14px;height:14px;margin-top:3px;border:1.5px solid var(--dsw-alias-border-l2);border-radius:50%;box-sizing:border-box}
.ncs-radio-on{border-color:var(--dsw-alias-brand-primary);background:radial-gradient(circle,var(--dsw-alias-brand-primary) 0 38%,transparent 40%)}
.ncs-checkmark{flex:none;color:var(--dsw-alias-brand-primary);font-size:13px;line-height:20px}
.ncs-failure{color:var(--dsw-alias-state-error-primary)}
.ncs-footer{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:14px 24px 20px;border-top:1px solid var(--dsw-alias-border-l1)}
.ncs-footer-note{flex-basis:100%;margin:0;text-align:right;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.ncs-footer-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-left:auto}
.ncs-btn{height:34px;padding:0 14px;border:1px solid transparent;border-radius:8px;font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap}
.ncs-btn:disabled{opacity:.5;cursor:default}
.ncs-btn-secondary{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.ncs-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:500}
.ncs-alert{margin:0 0 10px;padding:8px 10px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.ncs-loading{margin:0 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.ncs-badge-soft{display:inline-block;padding:0 5px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:10px;line-height:15px;color:var(--dsw-alias-label-secondary)}
.ncs-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:560px){
  .ncs-overlay{padding:8px}
  .ncs-dialog{max-height:calc(100dvh - 16px);border-radius:12px}
  .ncs-head{padding:16px 16px 8px}
  .ncs-body{padding:2px 16px 12px}
  .ncs-footer{padding:12px 16px 16px}
  .ncs-field{grid-template-columns:1fr;gap:4px}
  .ncs-field-label{padding-top:0}
  .ncs-field-hint,.ncs-field-error{grid-column:1}
  .ncs-tree{max-height:40vh}
  .ncs-footer{flex-wrap:wrap}
  .ncs-btn{flex:1 1 auto}
}
`;

/**
 * @param {object} React - the browser module table's React.
 * @returns {{inject: string[], apply: (ctx: object) => void}}
 */
export function createPlugin(React) {
  const h = React.createElement;

  function localeIdOf(ctx) {
    try {
      const snapshot = ctx.locale.getLocale();
      if (typeof snapshot === 'string') return snapshot;
      if (snapshot && typeof snapshot.id === 'string') return snapshot.id;
      if (snapshot && typeof snapshot.locale === 'string') return snapshot.locale;
    } catch (_error) { /* fall through */ }
    return 'en';
  }

  function pluralFor(ctx) {
    return (count, kind) => {
      const n = Number.isFinite(count) ? Math.abs(Math.trunc(count)) : 0;
      if (localeIdOf(ctx).toLowerCase().startsWith('ru')) {
        const mod10 = n % 10;
        const mod100 = n % 100;
        if (mod10 === 1 && mod100 !== 11) return kind + 'One';
        if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return kind + 'Few';
        return kind + 'Many';
      }
      return n === 1 ? kind + 'One' : kind + 'Many';
    };
  }

  class OverlayBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { failed: false };
    }
    static getDerivedStateFromError() {
      return { failed: true };
    }
    componentDidCatch(error) {
      try { this.props.onError(error); } catch (_error) { /* the controller degrades itself */ }
    }
    render() {
      return this.state.failed ? null : this.props.children;
    }
  }

  function OverlayRoot(props) {
    return h(OverlayBoundary, { onError: props.onError }, h(Overlay, props));
  }

  function Field(props) {
    const { label, hint, error, retry, children, t, disabled, htmlFor } = props;
    return h('div', { className: 'ncs-field' + (disabled ? ' ncs-field-disabled' : '') },
      h('label', { className: 'ncs-field-label', htmlFor }, label),
      h('div', { className: 'ncs-field-control' }, children),
      error ? h('p', { className: 'ncs-field-error' }, error,
        retry ? h('button', { type: 'button', className: 'ncs-link', onClick: retry, disabled }, t('retry')) : null) : null,
      hint ? h('p', { className: 'ncs-field-hint' }, hint) : null);
  }

  function findSelectedModel(tree, selection) {
    if (!selection || !tree) return undefined;
    const provider = tree.providers.find(item => item.id === selection.provider)
      ?? tree.providers.find(item => item.retained);
    if (!provider) return undefined;
    return provider.models.find(item => item.id === selection.model)
      ?? (provider.retained ? provider.models[0] : undefined);
  }

  function Overlay(props) {
    const { store, actions, plural } = props;
    const t = props.translate ?? props.t;
    const presetLabel = typeof props.presetLabel === 'function'
      ? props.presetLabel
      : (item => item.name || item.id);
    const permissionLabel = typeof props.permissionLabel === 'function'
      ? props.permissionLabel
      : (item => {
        const key = permissionLabelKey(item.value);
        return key ? t(key) : (item.name || item.value);
      });
    const state = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    const titleId = React.useId();
    const subtitleId = React.useId();
    const workspaceFieldId = React.useId();
    const presetFieldId = React.useId();
    const permissionFieldId = React.useId();
    const reasonId = React.useId();
    const dialogRef = React.useRef(null);

    React.useEffect(() => {
      if (!state.open) return;
      const node = dialogRef.current;
      if (node) node.focus({ preventScroll: true });
    }, [state.open]);

    if (!state.open) return null;

    function onDialogKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!state.busy) actions.cancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const nodes = Array.from(root.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]'))
        .filter(node => !node.closest('[hidden]'));
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onBackdrop(event) {
      if (event.target !== event.currentTarget || state.busy) return;
      actions.cancel();
    }

    const sessionMode = state.modalMode === 'session';
    const workspace = state.workspaces.find(item => item.id === state.values.workspaceId);
    const workspaceListed = state.values.workspaceId == null || workspace !== undefined;
    const showWorkspace = state.workspaces.length > 0 || state.current.workspaceId != null || state.errors.workspaces;
    const preset = state.presets.find(item => item.id === state.values.preset);
    const presetListed = state.values.preset == null || preset !== undefined;
    const showPreset = state.presets.length > 0 || state.current.preset != null || state.errors.presets;
    const permission = state.permissions.find(item => item.value === state.values.permission);
    const permissionListed = state.values.permission == null || permission !== undefined;
    const showPermission = state.permissions.length > 0 || state.current.permission != null || state.errors.permissions;
    const summary = summaryOf(state.tree, state.selection);
    const selectedModel = findSelectedModel(state.tree, state.selection);
    const selectedHasEfforts = (selectedModel?.efforts?.length ?? 0) > 0;
    const effortLabel = !state.selection ? '—'
      : selectedHasEfforts ? (summary.effortName || t('adapterDefault')) : '—';
    const presetHint = preset?.description;
    const permissionHint = permission?.description;
    const riskAuto = state.risk.kind === 'auto';
    const stageKey = state.stage === 'uploading' ? 'uploading'
      : state.stage === 'applying' ? 'applying'
        : state.stage === 'sending' ? 'sending' : 'preparing';
    const sendReason = state.busy ? t('busyHint')
      : state.loading ? t('loading')
        : state.fatal ? t('errorTitle')
          : !state.connected ? t('notConnected')
            : state.risk.required && !state.risk.acknowledged ? t(riskAuto ? 'riskAutoTitle' : 'riskFullTitle')
              : !state.canSend ? t('invalid')
                : null;

    return [
      h('style', { key: 'ncs-style' }, CSS),
      h('div', { key: 'ncs-overlay', className: 'ncs-overlay', onMouseDown: onBackdrop },
        h('div', {
          className: 'ncs-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          'aria-describedby': subtitleId,
          tabIndex: -1,
          ref: dialogRef,
          onKeyDown: onDialogKeyDown,
        },
        h('header', { className: 'ncs-head' },
          h('h2', { id: titleId, className: 'ncs-title' }, t(sessionMode ? 'dispatcherTitle' : 'title')),
          h('p', { id: subtitleId, className: 'ncs-subtitle' }, t(sessionMode ? 'dispatcherSubtitle' : 'subtitle')),
          sessionMode ? null : h('div', { className: 'ncs-message' },
            h('span', { className: 'ncs-message-label' }, t('message')),
            h('span', { className: 'ncs-message-text' }, state.message.text || '—'),
            state.message.attachments > 0
              ? h('span', { className: 'ncs-badge' }, t('attachments', { n: state.message.attachments }))
              : null)),
        h('div', { className: 'ncs-body' },
          state.loading ? h('p', { className: 'ncs-loading' }, t('loading')) : null,
          state.error ? h('div', { className: 'ncs-alert', role: 'alert' }, t('errorTitle') + ': ' + state.error) : null,
          !sessionMode && showWorkspace ? h(Field, {
            label: t('workspace'),
            htmlFor: workspaceFieldId,
            hint: state.changed.workspace
              ? t('workspaceHint', { name: workspace?.title || state.values.workspaceId || '' })
              : state.values.workspaceId == null ? t('noWorkspace') : workspace?.path,
            error: state.errors.workspaces,
            retry: state.errors.workspaces ? () => actions.retry() : undefined,
            t,
            disabled: state.busy || state.loading,
          }, h('select', {
            id: workspaceFieldId,
            className: 'ncs-select',
            value: state.values.workspaceId ?? '',
            disabled: state.busy || state.loading || !!state.errors.workspaces,
            onChange: event => actions.setField('workspaceId', event.target.value || null),
          },
          state.current.workspaceId == null ? h('option', { value: '' }, t('noWorkspace')) : null,
          workspaceListed ? null : h('option', { value: state.values.workspaceId, disabled: true }, state.values.workspaceId),
          state.workspaces.map(item => h('option', { key: item.id, value: item.id }, item.title)))) : null,
          !sessionMode && showPreset ? h(Field, {
            label: t('sessionMode'),
            htmlFor: presetFieldId,
            hint: presetHint,
            error: state.errors.presets,
            retry: state.errors.presets ? () => actions.retry() : undefined,
            t,
            disabled: state.busy || state.loading,
          }, h('select', {
            id: presetFieldId,
            className: 'ncs-select',
            value: state.values.preset ?? '',
            disabled: state.busy || state.loading || !!state.errors.presets,
            onChange: event => actions.setField('preset', event.target.value || null),
          },
          state.values.preset == null ? h('option', { value: '' }, t('fieldUnavailable')) : null,
          presetListed ? null : h('option', { value: state.values.preset, disabled: true }, state.values.preset),
          state.presets.map(item => {
            const base = presetLabel(item);
            const name = item.id === state.current.preset ? `${base} ${t('currentOption')}` : base;
            return h('option', { key: item.id, value: item.id }, name);
          }))) : null,
          !sessionMode && showPermission ? h(Field, {
            label: t('accessMode'),
            htmlFor: permissionFieldId,
            hint: permissionHint,
            error: state.errors.permissions,
            retry: state.errors.permissions ? () => actions.retry() : undefined,
            t,
            disabled: state.busy || state.loading,
          },
          h('select', {
            id: permissionFieldId,
            className: 'ncs-select',
            value: state.values.permission ?? '',
            disabled: state.busy || state.loading || !!state.errors.permissions,
            onChange: event => actions.setField('permission', event.target.value || null),
          },
          state.values.permission == null ? h('option', { value: '' }, t('fieldUnavailable')) : null,
          permissionListed ? null : h('option', { value: state.values.permission, disabled: true }, state.values.permission),
          state.permissions.map(item => {
            const base = permissionLabel(item);
            const name = item.value === state.current.permission ? `${base} ${t('currentOption')}` : base;
            return h('option', { key: item.value, value: item.value }, name);
          })),
          !sessionMode && state.risk.required ? h('div', { className: 'ncs-risk' },
            h('strong', null, t(riskAuto ? 'riskAutoTitle' : 'riskFullTitle')),
            h('p', null, t(riskAuto ? 'riskAutoText' : 'riskFullText')),
            h('label', { className: 'ncs-check' },
              h('input', {
                type: 'checkbox',
                checked: state.risk.acknowledged,
                disabled: state.busy,
                onChange: event => actions.ack(event.target.checked),
              }),
              h('span', null, t(riskAuto ? 'riskAutoAck' : 'riskFullAck')))) : null) : null,
          !sessionMode ? h('section', { className: 'ncs-field', style: { display: 'block' } },
            h('div', { className: 'ncs-section-head' },
              h('div', { className: 'ncs-field-label' }, t('modelSection')),
              h('div', { className: 'ncs-summary', 'aria-live': 'polite' },
                h('span', { className: 'ncs-summary-item' }, h('span', { className: 'ncs-summary-label' }, t('provider') + ': '), h('b', null, summary.providerName || '—')),
                h('span', { className: 'ncs-summary-item' }, h('span', { className: 'ncs-summary-label' }, t('model') + ': '), h('b', null, summary.modelName || '—')),
                h('span', { className: 'ncs-summary-item' }, h('span', { className: 'ncs-summary-label' }, t('reasoning') + ': '), h('b', null, effortLabel)),
                state.tree.retained ? h('span', { className: 'ncs-badge-soft' }, t('currentNotListed')) : null)),
            h(ModelTree, { state, actions, t, plural, showModelHint: state.changed.model || state.changed.workspace })) : null,
          h(DispatcherPanel, { state, actions, t, plural })),
        h('footer', { className: 'ncs-footer' },
          sessionMode ? null : sendReason ? h('p', { id: reasonId, className: 'ncs-footer-note' }, sendReason) : null,
          h('div', { className: 'ncs-footer-actions' },
            h('button', {
              type: 'button',
              className: 'ncs-btn ncs-btn-secondary',
              onClick: () => actions.cancel(),
              disabled: state.busy,
            }, t('cancel')),
            sessionMode ? h('button', {
              type: 'button',
              className: 'ncs-btn ncs-btn-primary',
              onClick: () => { void actions.saveSession(); },
              disabled: state.busy || state.loading || state.dispatcher?.saving === true,
            }, t('saveSession')) : h('button', {
              type: 'button',
              className: 'ncs-btn ncs-btn-primary',
              onClick: () => { void actions.confirm(); },
              disabled: !state.canSend || state.dispatcher?.loaded !== true,
              'aria-describedby': sendReason ? reasonId : undefined,
            }, state.busy ? t(stageKey) : t(state.sendLabel)))))),
    ];
  }

  function presetTitle(preset, t) {
    if (!preset?.builtin) return preset?.name || preset?.id || '';
    if (preset.id === 'coordinator') return t('presetCoordinator');
    if (preset.id === 'researcher' || preset.id === 'research') return t('presetResearch');
    if (preset.id === 'read-only') return t('presetReadOnly');
    return preset.name || preset.id;
  }

  function routeKey(route) {
    return route ? route.provider + '\u0000' + route.model : '';
  }

  function routeLabel(route, state) {
    if (!route) return '';
    let providerName = route.provider;
    let modelName = route.model;
    try {
      const provider = state.tree?.providers?.find(item => item && item.id === route.provider);
      if (provider) {
        providerName = provider.name || providerName;
        const model = (provider.models ?? []).find(item => item && item.id === route.model);
        if (model?.name) modelName = model.name;
      }
    } catch (_error) { /* labels are optional */ }
    return providerName + ' · ' + modelName;
  }

  function routeEfforts(route, state) {
    if (!route) return [];
    try {
      const provider = state.tree?.providers?.find(item => item && item.id === route.provider);
      const model = (provider?.models ?? []).find(item => item && item.id === route.model);
      return Array.isArray(model?.efforts) ? model.efforts.filter(item => item && typeof item.id === 'string') : [];
    } catch (_error) {
      return [];
    }
  }

  function DispatcherPanel({ state, actions, t }) {
    const d = state.dispatcher;
    if (!d || !d.loaded) {
      return h('section', { className: 'sd-panel' },
        h('div', { className: 'sd-panel-head' }, t('dispatcherSection')),
        h('p', { className: 'sd-message' }, d?.error || t('loading')));
    }
    if (d.error) {
      return h('section', { className: 'sd-panel' },
        h('div', { className: 'sd-panel-head' }, t('dispatcherSection')),
        h('p', { className: 'sd-warning' }, t('dispatcherUnavailable') + ' ' + d.error));
    }
    const record = d.record;
    const allowedSet = new Set(record.toolsMask.allowed);
    const locked = state.busy || d.saving === true;
    const query = d.toolFilter.trim().toLowerCase();
    const allTools = Array.isArray(d.tools) ? d.tools : [];
    const visibleTools = allTools.filter(tool => {
      if (!tool || typeof tool.name !== 'string') return false;
      if (query === '') return true;
      return tool.name.toLowerCase().includes(query) ||
        (typeof tool.description === 'string' && tool.description.toLowerCase().includes(query));
    }).sort((a, b) => a.name.localeCompare(b.name));
    const missing = [...allowedSet]
      .filter(name => !allTools.some(tool => tool && tool.name === name))
      .sort();
    const route = record.subagent;
    const routes = Array.isArray(d.subagentRoutes?.routes) ? d.subagentRoutes.routes : [];
    const routeChoice = routeKey(route);
    const routeOptions = routes.some(item => routeKey(item) === routeChoice) || !route
      ? routes
      : [...routes, route];
    const efforts = routeEfforts(route, state);
    const pinnedEffort = typeof route?.reasoningEffort === 'string' ? route.reasoningEffort : '';
    const pinnedEffortMissing = pinnedEffort !== '' && !efforts.some(item => item.id === pinnedEffort);
    // Keep a pinned effort visible even when the current catalog no longer
    // lists it, so the dispatcher can show the pin and let the user clear/change it.
    const effortOptions = pinnedEffortMissing ? [...efforts, { id: pinnedEffort, name: pinnedEffort }] : efforts;
    const preset = d.presets.find(item => item && item.id === d.selectedPresetId);
    const routeDisabled = !d.subagentRoutes?.available || d.subagentRouteCapable !== true;
    const teamDisabled = d.agentTeam?.available !== true;

    return h('section', { className: 'sd-panel' },
      h('div', { className: 'sd-panel-head' }, t('dispatcherSection')),
      d.storageReady === false ? h('p', { className: 'sd-warning' }, t('storageWarning')) : null,
      h('label', { className: 'sd-check' },
        h('input', {
          type: 'checkbox',
          checked: d.agentTeamWanted === true,
          disabled: locked || teamDisabled,
          onChange: event => actions.setAgentTeam(event.target.checked),
        }),
        h('span', null,
          t('agentTeam'),
          h('span', { className: 'sd-hint', style: { display: 'block' } },
            teamDisabled ? (d.agentTeam?.reason || t('agentTeamUnavailable')) : t('agentTeamHint')))),
      h('label', { className: 'sd-check' },
        h('input', {
          type: 'checkbox',
          checked: record.toolsMask.enabled === true,
          disabled: locked,
          onChange: event => actions.setToolsMaskEnabled(event.target.checked),
        }),
        h('span', null,
          t('toolsMask'),
          h('span', { className: 'sd-hint', style: { display: 'block' } }, t('toolsMaskHint')))),
      h('div', { className: 'sd-row' },
        h('select', {
          className: 'sd-select',
          'aria-label': t('presets'),
          value: d.selectedPresetId || '',
          disabled: locked,
          onChange: event => actions.applyPreset(event.target.value),
        },
        h('option', { value: '' }, t('presetPlaceholder')),
        (d.presets ?? []).map(item => h('option', { key: item.id, value: item.id },
          presetTitle(item, t))))),
      h('p', { className: 'sd-hint' }, t('presetSaveHint')),
      h('div', { className: 'sd-row' },
        h('input', {
          className: 'sd-input',
          type: 'text',
          value: d.presetName,
          placeholder: t('presetName'),
          'aria-label': t('presetName'),
          disabled: locked,
          maxLength: 80,
          onChange: event => actions.setPresetName(event.target.value),
        }),
        h('button', {
          type: 'button',
          className: 'sd-btn',
          disabled: locked,
          onClick: () => { void actions.savePreset(); },
        }, t('savePreset')),
        preset && preset.builtin !== true ? h('button', {
          type: 'button',
          className: 'sd-btn',
          disabled: locked,
          onClick: () => { void actions.deletePreset(); },
        }, t('deletePreset')) : null),
      h('div', { className: 'sd-row' },
        h('input', {
          className: 'sd-input',
          type: 'search',
          value: d.toolFilter,
          placeholder: t('toolsSearch'),
          'aria-label': t('toolsSearch'),
          disabled: locked,
          onChange: event => actions.setToolFilter(event.target.value),
        }),
        h('span', { className: 'sd-message' }, t('toolsCount', { n: record.toolsMask.allowed.length }))),
      h('div', { className: 'sd-tools', role: 'group', 'aria-label': t('toolsMask') },
        visibleTools.length === 0 && missing.length === 0
          ? h('p', { className: 'sd-message', style: { padding: '8px' } }, t('toolsNone'))
          : [
              ...visibleTools.map(tool => h('label', {
                key: 'tool:' + tool.name,
                className: 'sd-tool-row',
              },
              h('input', {
                type: 'checkbox',
                checked: allowedSet.has(tool.name),
                disabled: locked,
                onChange: () => actions.toggleTool(tool.name),
              }),
              h('span', { style: { minWidth: 0 } },
                h('span', { className: 'sd-tool-name' }, tool.name),
                tool.description ? h('span', { className: 'sd-tool-desc', title: tool.description }, tool.description) : null))),
              ...missing.map(name => h('label', {
                key: 'missing:' + name,
                className: 'sd-tool-row sd-tool-missing',
              },
              h('input', {
                type: 'checkbox',
                checked: true,
                disabled: locked,
                onChange: () => actions.toggleTool(name),
              }),
              h('span', null,
                h('span', { className: 'sd-tool-name' }, name),
                h('span', { className: 'sd-hint', style: { display: 'block' } }, t('toolsUnavailable'))))),
            ]),
      h('div', { className: 'sd-row' },
        h('select', {
          className: 'sd-select',
          'aria-label': t('subagentModel'),
          value: routeChoice,
          disabled: locked || routeDisabled,
          onChange: event => {
            const value = event.target.value;
            const picked = routeOptions.find(item => routeKey(item) === value);
            actions.setSubagentRoute(picked?.provider ?? '', picked?.model ?? '', '');
          },
        },
        h('option', { value: '' }, t('subagentInherit')),
        routeOptions.map(item => h('option', { key: routeKey(item), value: routeKey(item) }, routeLabel(item, state)))),
        effortOptions.length > 0 ? h('select', {
          className: 'sd-select',
          style: { flex: '0 1 160px' },
          'aria-label': t('subagentReasoning'),
          value: route?.reasoningEffort ?? '',
          disabled: locked || routeDisabled,
          onChange: event => actions.setSubagentRoute(route?.provider ?? '', route?.model ?? '', event.target.value),
        },
        h('option', { value: '' }, t('adapterDefault')),
        effortOptions.map(effort => h('option', { key: effort.id, value: effort.id }, effort.name || effort.id))) : null),
      routeDisabled ? h('p', { className: 'sd-hint' },
        d.subagentRoutes?.reason || (!d.subagentRouteCapable ? t('subagentCapabilityUnavailable') : t('subagentUnavailable'))) : null,
      d.subagentEffortUnavailable ? h('p', { className: 'sd-warning', role: 'alert' },
        d.subagentEffortUnavailable.message) : null,
      h('label', { className: 'sd-check' },
        h('input', {
          type: 'checkbox',
          checked: record.guidance === true,
          disabled: locked,
          onChange: event => actions.setGuidance(event.target.checked),
        }),
        h('span', null,
          t('guidance'),
          h('span', { className: 'sd-hint', style: { display: 'block' } }, t('guidanceHint')))),
      h('label', { className: 'sd-check' },
        h('input', {
          type: 'checkbox',
          checked: record.webSearchReminder === true,
          disabled: locked,
          onChange: event => actions.setWebSearchReminder(event.target.checked),
        }),
        h('span', null,
          t('webSearchReminder'),
          h('span', { className: 'sd-hint', style: { display: 'block' } }, t('webSearchReminderHint')))),
      d.message ? h('p', { className: 'sd-message', role: 'status' }, d.message) : null);
  }

  function DispatcherGlyph({ masked }) {
    if (masked) {
      return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M8 1.8 13 3.7v4.1c0 3-2 5.3-5 6.4-3-1.1-5-3.4-5-6.4V3.7L8 1.8Z' }),
        h('path', { d: 'm5.7 7.9 1.6 1.6 3-3.2' }));
    }
    return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M8 1.8 13 3.7v4.1c0 3-2 5.3-5 6.4-3-1.1-5-3.4-5-6.4V3.7L8 1.8Z' }),
      h('path', { d: 'M5.5 8h5' }));
  }

  function DispatcherButton(props) {
    const { sessionId, controller, t } = props;
    const [summary, setSummary] = React.useState(null);
    const modal = React.useSyncExternalStore(controller.store.subscribe, controller.store.getSnapshot);
    React.useEffect(() => {
      let active = true;
      const load = () => {
        Promise.resolve(controller.summaryFor(sessionId)).then((next) => {
          if (active && next) setSummary(next);
        }).catch(() => {});
      };
      setSummary(null);
      load();
      return () => { active = false; };
    }, [sessionId, controller]);
    const wasOpen = React.useRef(modal.open);
    React.useEffect(() => {
      if (wasOpen.current && !modal.open) {
        Promise.resolve(controller.summaryFor(sessionId)).then((next) => {
          if (next) setSummary(next);
        }).catch(() => {});
      }
      wasOpen.current = modal.open;
    }, [modal.open, sessionId, controller]);
    const masked = summary?.toolsMaskEnabled === true;
    const parts = [t('dispatcherButton')];
    if (summary) {
      parts.push(masked ? t('buttonMasked', { n: summary.toolCount }) : t('buttonUnmasked'));
      if (summary.subagent) parts.push(summary.subagent.provider + ' · ' + summary.subagent.model);
      if (summary.agentTeamEnabled) parts.push(t('buttonTeam'));
    }
    const label = parts.join(' · ');
    const onClick = () => {
      try {
        const binding = controller && props.sessionId
          ? (props.services?.sessions?.binding?.(props.sessionId) ?? null) : null;
        if (!binding) return;
        controller.openExisting(binding);
      } catch (_error) { /* button is best-effort */ }
    };
    return h('div', { className: 'sd-dock' },
      h('style', { key: 'sd-style' }, CSS),
      h('button', {
        type: 'button',
        className: 'sd-dock-btn',
        'data-masked': masked ? 'true' : 'false',
        'aria-label': label,
        title: label,
        onClick,
      },
      h('span', { className: 'sd-dock-glyph' }, h(DispatcherGlyph, { masked })),
      h('span', { className: 'sd-dock-label' }, t('dispatcherButton'))));
  }

  function ModelTree({ state, actions, t, plural, showModelHint }) {
    const treeRef = React.useRef(null);
    const hintId = React.useId();
    const rows = React.useMemo(
      () => visibleRows(state.tree, state.expanded, state.filter, state.selection),
      [state.tree, state.expanded, state.filter, state.selection],
    );
    const selectedKey = React.useMemo(
      () => rowKeyForSelection(state.tree, state.selection),
      [state.tree, state.selection],
    );
    const [activeKey, setActiveKey] = React.useState(selectedKey);

    React.useEffect(() => {
      if (rows.length === 0) {
        if (activeKey != null) setActiveKey(null);
        return;
      }
      if (activeKey != null && rows.some(row => row.key === activeKey)) return;
      const fallback = selectedKey != null && rows.some(row => row.key === selectedKey)
        ? selectedKey
        : rows[0].key;
      setActiveKey(fallback);
    }, [rows, selectedKey, activeKey]);

    function focusRow(key) {
      const root = treeRef.current;
      if (!root || key == null) return;
      const target = Array.from(root.querySelectorAll('[data-key]')).find(node => node.dataset.key === key);
      if (!target) return;
      if (typeof target.focus === 'function') target.focus({ preventScroll: true });
      if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
    }

    function activate(key) {
      if (key == null) return;
      setActiveKey(key);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => focusRow(key));
      else focusRow(key);
    }

    function onKeyDown(event, row) {
      const currentIndex = rows.findIndex(item => item.key === row.key);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        activate(moveRow(rows, row.key, event.key === 'ArrowDown' ? 1 : -1));
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (row.hasChildren && !row.expanded) actions.toggleRow(row);
        else activate(childRow(rows, row.key));
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (row.expanded) actions.toggleRow(row);
        else activate(parentRow(rows, row.key));
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        activate(rows[0]?.key ?? null);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        activate(rows[rows.length - 1]?.key ?? null);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (row.kind === 'provider' || row.kind === 'model' || row.kind === 'effort' || row.kind === 'more') {
          actions.pickRow(row);
          setActiveKey(row.key);
        }
      }
    }

    function onFilterKeyDown(event) {
      if (event.key === 'Escape' && state.filter !== '') {
        event.preventDefault();
        event.stopPropagation();
        actions.setFilter('');
        return;
      }
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      activate(activeKey ?? rows[0]?.key ?? null);
    }

    function renderRow(row) {
      const selected = row.selected === true;
      const indent = 8 + (row.level - 1) * 18;
      const classes = ['ncs-row', selected ? 'ncs-row-selected' : '', row.retained ? 'ncs-row-retained' : ''].filter(Boolean).join(' ');
      const common = {
        key: row.key,
        className: classes,
        role: 'treeitem',
        'data-key': row.key,
        'data-selected': selected ? 'true' : 'false',
        'aria-level': row.level,
        tabIndex: row.key === activeKey ? 0 : -1,
        style: { paddingLeft: indent + 'px' },
        onClick: () => { setActiveKey(row.key); actions.pickRow(row); },
        onFocus: () => setActiveKey(row.key),
        onKeyDown: event => onKeyDown(event, row),
      };
      if (row.kind === 'provider' || row.kind === 'model' || row.kind === 'effort') common['aria-selected'] = selected;
      if (row.hasChildren) common['aria-expanded'] = row.expanded === true;

      if (row.kind === 'failure') {
        const message = typeof row.message === 'string' ? row.message : '';
        const shown = message.length > 220 ? message.slice(0, 217) + '…' : message;
        return h('div', common,
          h('span', { className: 'ncs-chevron ncs-chevron-empty', 'aria-hidden': true }, ''),
          h('span', { className: 'ncs-row-main ncs-failure', title: message }, t('providerFailed') + ' ' + shown));
      }
      if (row.kind === 'more') {
        return h('div', common,
          h('span', { className: 'ncs-chevron ncs-chevron-empty', 'aria-hidden': true }, ''),
          h('span', { className: 'ncs-row-main' }, h('span', { className: 'ncs-link' }, t('showAll', { n: row.count }))));
      }
      if (row.kind === 'effort') {
        return h('div', common,
          h('span', { className: 'ncs-radio' + (selected ? ' ncs-radio-on' : ''), 'aria-hidden': true }),
          h('span', { className: 'ncs-row-main' },
            h('span', { className: 'ncs-row-name' }, row.name || t('adapterDefault')),
            row.description ? h('span', { className: 'ncs-row-meta' }, row.description) : null));
      }
      const isProvider = row.kind === 'provider';
      return h('div', common,
        h('span', {
          className: 'ncs-chevron' + (row.hasChildren ? '' : ' ncs-chevron-empty') + (row.expanded ? ' ncs-chevron-open' : ''),
          'aria-hidden': true,
          onClick: row.hasChildren ? (event) => { event.stopPropagation(); actions.toggleRow(row); } : undefined,
        }, row.hasChildren ? '›' : ''),
        h('span', { className: 'ncs-row-main' },
          isProvider && selected ? h('span', { className: 'ncs-dot', 'aria-hidden': true }) : null,
          h('span', { className: 'ncs-row-name' }, row.name),
          row.retained ? h('span', { className: 'ncs-badge-soft' }, t('currentNotListed')) : null,
          isProvider && row.failure !== undefined
            ? h('span', { className: 'ncs-row-meta ncs-failure' }, t('providerFailed'))
            : null,
          isProvider && row.modelCount > 0 ? h('span', { className: 'ncs-row-meta' }, t(plural(row.modelCount, 'model'), { n: row.modelCount })) : null,
          !isProvider && row.effortCount > 0 ? h('span', { className: 'ncs-row-meta' }, t(plural(row.effortCount, 'effort'), { n: row.effortCount })) : null,
          !isProvider && selected ? h('span', { className: 'ncs-checkmark', 'aria-hidden': true }, '✓') : null));
    }

    return h('div', { className: 'ncs-model-body' },
      h('div', { className: 'ncs-tree-tools' },
        h('input', {
          className: 'ncs-filter',
          type: 'search',
          value: state.filter,
          placeholder: t('filter'),
          'aria-label': t('filter'),
          disabled: state.busy || state.loading || !!state.errors.models,
          onChange: event => actions.setFilter(event.target.value),
          onKeyDown: onFilterKeyDown,
        }),
        h('button', {
          type: 'button',
          className: 'ncs-link',
          onClick: () => actions.collapseAll(),
          disabled: state.busy || state.loading,
        }, t('collapseAll'))),
      h('div', { className: 'ncs-tree', role: 'tree', 'aria-label': t('treeLabel'), 'aria-describedby': hintId, ref: treeRef },
        rows.length === 0
          ? h('div', { className: 'ncs-tree-empty' },
            state.loading ? t('modelsLoading')
              : state.filter.trim() !== '' ? t('noMatches')
                : state.errors.models ? t('fieldUnavailable') : t('noModels'))
          : rows.map(renderRow)),
      h('p', { id: hintId, className: 'ncs-sr' }, t('treeHint')),
      state.filter.trim() !== '' ? h('p', { className: 'ncs-field-hint' }, t('filterReasoningHint')) : null,
      state.errors.models ? h('p', { className: 'ncs-field-error' }, state.errors.models,
        h('button', { type: 'button', className: 'ncs-link', onClick: () => actions.retry(), disabled: state.busy }, t('retry'))) : null,
      showModelHint ? h('p', { className: 'ncs-field-hint' }, t('modelDefaultHint')) : null);
  }

  function apply(ctx) {
    const NS_LOCAL = NS;
    ctx.effect(() => {
      const disposers = [
        ctx.locale.register(NS_LOCAL, 'en', COPY.en),
        ctx.locale.register(NS_LOCAL, 'ru', COPY.ru),
      ];
      return () => { for (const dispose of disposers.reverse()) dispose(); };
    }, 'new-chat-settings: dictionaries');

    const t = ctx.locale.bind(NS_LOCAL);
    const plural = pluralFor(ctx);

    function mountDispatcherRemote() {
      const unavailable = () => new Error('Session dispatcher Remote is unavailable');
      let stopped = false;
      let service;
      let unmount;
      let injectFiber;
      let injectTimeout;
      let closing;
      let resolveReady;
      let rejectReady;
      const ready = new Promise((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const setup = Promise.resolve().then(async () => {
        if (stopped || typeof ctx.remote?.$mount !== 'function') throw unavailable();
        unmount = await ctx.remote.$mount({ package: PACKAGE_NAME, descriptors: createDescriptors() });
        if (typeof unmount !== 'function') throw new Error('Session dispatcher Remote registration was not confirmed');
        if (stopped) return;
        if (typeof ctx.inject !== 'function') {
          service = typeof ctx.get === 'function' ? ctx.get(REMOTE_INJECT) : ctx.remote?.[REMOTE_NAMESPACE];
          if (!service) throw unavailable();
          resolveReady();
          return;
        }
        injectTimeout = setTimeout(() => {
          rejectReady(new Error('Timed out waiting for Session dispatcher Remote injection'));
        }, 5000);
        injectFiber = ctx.inject([REMOTE_INJECT], (scopedCtx) => {
          if (stopped) return;
          try {
            const injected = scopedCtx.remote[REMOTE_NAMESPACE];
            if (!injected) throw unavailable();
            scopedCtx.on('dispose', () => {
              if (service === injected) service = undefined;
            });
            service = injected;
            void activation.then(resolveReady, rejectReady);
          } catch (error) {
            rejectReady(error);
          }
        });
      });
      const activation = setup.then(() => injectFiber);
      void activation.catch(rejectReady);
      void ready.then(() => clearTimeout(injectTimeout), () => dispose().catch(() => {}));

      function dispose() {
        if (closing) return closing;
        stopped = true;
        service = undefined;
        clearTimeout(injectTimeout);
        rejectReady(unavailable());
        closing = setup.catch(() => {}).then(async () => {
          try {
            await injectFiber?.dispose?.();
          } finally {
            if (typeof unmount === 'function') await unmount();
          }
        });
        return closing;
      }

      return {
        async call(method, ...args) {
          await ready;
          if (typeof service?.[method] !== 'function') throw unavailable();
          const { ok, value, error } = await service[method](...args);
          if (ok !== true) throw error ?? new Error('Session dispatcher Remote call failed');
          if (value?.ok === false) throw value.error ?? new Error('Session dispatcher Remote call failed');
          return value;
        },
        dispose,
      };
    }

    const dispatcherRemote = mountDispatcherRemote();
    ctx.effect(() => () => { void dispatcherRemote.dispose().catch(() => {}); }, 'session-dispatcher: remote');
    const services = {
      sessions: ctx.sessions,
      conversation: ctx.get('conversation'),
      workspaces: ctx.workspaces,
      uiWorkspace: ctx.uiWorkspace,
      remote: ctx.remote,
      modelDirectories: ctx.get('modelDirectories'),
      configForms: ctx.get('configForms'),
      connection: ctx.get('connection'),
      dispatcher: dispatcherRemote,
    };
    const controller = createSetupController({
      services,
      t,
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    });
    const store = controller.store;

    function safeBind(namespace) {
      try { return ctx.locale.bind(namespace); } catch (_error) { return () => undefined; }
    }
    function hostLabel(translate, key) {
      if (!key) return undefined;
      try {
        const value = translate(key);
        if (typeof value === 'string' && value !== '' && value !== key) return value;
      } catch (_error) { /* fall through */ }
      return undefined;
    }
    const translateAgentPreset = safeBind('settings.agentPreset');
    const translatePermissionAccess = safeBind('permission.access');
    const presetLabel = (item) => {
      const host = hostLabel(translateAgentPreset, presetLabelKey(item.id));
      return host ?? item.name ?? item.id;
    };
    const permissionLabel = (item) => {
      const host = hostLabel(translatePermissionAccess, permissionAccessLabelKey(item.value));
      if (host) return host;
      const copyKey = permissionLabelKey(item.value);
      const copy = copyKey ? t(copyKey) : undefined;
      return copy ?? item.name ?? item.value;
    };

    function syncConnected() {
      try {
        const generation = services.connection?.generation?.getSnapshot?.();
        controller.setConnected(generation !== undefined && generation !== null);
      } catch (_error) {
        controller.setConnected(true);
      }
    }
    syncConnected();
    ctx.effect(() => {
      let off = () => {};
      try {
        off = services.connection?.generation?.subscribe?.(syncConnected) ?? (() => {});
      } catch (_error) { off = () => {}; }
      return () => { try { off(); } catch (_error) { /* best-effort */ } };
    }, 'new-chat-settings: connection state');

    let overlayReady = false;
    ctx.effect(() => ctx.slots.inject('shell.overlay', () => {
      overlayReady = true;
      let off = () => {};
      try {
        off = ctx.slots.register({
          name: 'shell.overlay',
          id: 'session-dispatcher',
          locale: NS_LOCAL,
          inject: () => ({
            store,
            actions: controller.actions,
            plural,
            translate: t,
            presetLabel,
            permissionLabel,
            onError: () => controller.degrade(),
          }),
        }, OverlayRoot);
      } catch (error) {
        overlayReady = false;
        console.error('[new-chat-settings] overlay registration failed:', error);
        return () => {};
      }
      return () => {
        overlayReady = false;
        off();
      };
    }), 'new-chat-settings: overlay');

    ctx.effect(() => ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
      name: 'conversation.input.left',
      id: 'session-dispatcher',
      order: 20,
      locale: NS_LOCAL,
      inject: (sessionId) => ({ sessionId, controller, t, services }),
    }, DispatcherButton)), 'session-dispatcher: composer tool row');

    const wrapped = new Set();
    const wrappedShells = new WeakSet();
    const diag = {
      provideCalls: 0,
      sweepCalls: 0,
      attachCalls: 0,
      wrapCount: 0,
      skip: { degraded: 0, subagent: 0, nonblank: 0, noShell: 0, noSubmit: 0, already: 0, define: 0, effect: 0 },
      lastShellError: null,
      lastDefineError: null,
      lastAttachError: null,
      lastSweepError: null,
      lastProvideError: null,
      lastListError: null,
      interceptCalls: 0,
      lastIntercept: null,
      lastInterceptAt: null,
      openCalls: 0,
      lastOpenError: null,
      lastList: [],
      wrappedSessions: [],
    };

    function canIntercept(binding, shell) {
      diag.interceptCalls += 1;
      let reason = null;
      if (!overlayReady) reason = 'overlay';
      else if (controller.isDegraded()) reason = 'degraded';
      else if (controller.isOpen()) reason = 'open';
      else if (!controller.isConnected()) reason = 'disconnected';
      else if (controller.isConfirmed(binding.sessionId)) reason = 'confirmed';
      if (reason === null) {
        const snap = binding.session.getSnapshot();
        if (snap.subagent !== null) reason = 'subagent';
        else if (snap.blank !== true) reason = 'not-blank';
      }
      if (reason === null) {
        let retained = 0;
        try {
          retained = services.sessions.retainInfo(binding.sessionId).getSnapshot().retainedBy.mainView ?? 0;
        } catch (_error) {
          retained = 0;
        }
        if (retained <= 0) reason = 'not-main';
      }
      if (reason === null) {
        const state = shell.state?.getSnapshot?.();
        if (!state) reason = 'no-state';
        else if (state.phase !== 'plain') reason = 'phase:' + state.phase;
        else {
          const draft = typeof state.draft === 'string' ? state.draft : '';
          const attachments = Array.isArray(state.attachmentIds) ? state.attachmentIds.length : 0;
          if (draft.trim() === '' && attachments === 0) reason = 'empty';
          else if (/^\s*\//.test(draft)) reason = 'slash';
        }
      }
      diag.lastIntercept = reason ?? 'allowed';
      diag.lastInterceptAt = Date.now();
      return reason === null;
    }

    function attach(binding) {
      try {
        attachUnsafe(binding);
      } catch (error) {
        diag.lastAttachError = String(error);
      }
    }

    function attachUnsafe(binding) {
      diag.attachCalls += 1;
      if (controller.isDegraded()) { diag.skip.degraded += 1; return; }
      const snap = binding.session.getSnapshot();
      if (snap.subagent !== null) { diag.skip.subagent += 1; return; }
      if (snap.blank !== true) { diag.skip.nonblank += 1; return; }
      let shell;
      try {
        shell = services.conversation?.input?.for(binding.ctx);
      } catch (error) {
        diag.lastShellError = String(error);
        return;
      }
      if (!shell) { diag.skip.noShell += 1; return; }
      if (typeof shell.submit !== 'function') { diag.skip.noSubmit += 1; return; }
      if (wrappedShells.has(shell)) { diag.skip.already += 1; return; }
      let own;
      let original;
      try {
        own = Object.getOwnPropertyDescriptor(shell, 'submit');
        original = shell.submit;
      } catch (error) {
        diag.lastShellError = String(error);
        return;
      }
      if (typeof original !== 'function') { diag.skip.noSubmit += 1; return; }
      let retired = false;
      function wrappedSubmit(mode, source, allowEmpty) {
        if (!retired) {
          try {
            if (canIntercept(binding, shell)) {
              diag.openCalls += 1;
              try {
                const opening = controller.open({ binding, shell, mode, source });
                if (opening && typeof opening.catch === 'function') opening.catch(() => {});
              } catch (error) {
                diag.lastOpenError = String(error);
              }
              if (controller.isOpen()) return;
            }
          } catch (error) {
            diag.lastOpenError = String(error);
          }
        }
        return original.call(shell, mode, source, allowEmpty);
      }
      try {
        Object.defineProperty(shell, 'submit', {
          configurable: true,
          writable: true,
          value: wrappedSubmit,
        });
      } catch (error) {
        diag.skip.define += 1;
        diag.lastDefineError = String(error);
        return;
      }
      wrappedShells.add(shell);
      diag.wrapCount += 1;
      if (diag.wrappedSessions.length < 10) diag.wrappedSessions.push({ sessionId: binding.sessionId, blank: snap.blank });
      const entry = {
        shell,
        restore() {
          if (retired) return;
          retired = true;
          try {
            const current = Object.getOwnPropertyDescriptor(shell, 'submit');
            if (current && current.value === wrappedSubmit) {
              if (own) Object.defineProperty(shell, 'submit', own);
              else delete shell.submit;
            }
          } catch (_error) { /* another layer owns the method now */ }
        },
      };
      wrapped.add(entry);
      try {
        binding.ctx.effect(() => () => {
          entry.restore();
          wrapped.delete(entry);
        }, 'new-chat-settings: submit wrapper');
      } catch (error) {
        diag.skip.effect += 1;
        diag.lastAttachError = String(error);
      }
    }

    function sweep() {
      diag.sweepCalls += 1;
      try {
        const list = services.sessions.list.getSnapshot();
        const ids = Array.isArray(list.ids) ? list.ids : Object.keys(list.byId ?? {});
        diag.lastList = ids.slice(0, 10).map((sessionId) => {
          const summary = list.byId[sessionId];
          return {
            sessionId,
            blank: summary?.blank ?? null,
            mainView: summary?.retainedBy?.mainView ?? 0,
            binding: Boolean(services.sessions.binding(sessionId)),
          };
        });
        for (const sessionId of ids) {
          const summary = list.byId[sessionId];
          if (!summary || summary.blank !== true) continue;
          const binding = services.sessions.binding(sessionId);
          if (binding) attach(binding);
        }
        controller.closeIfStale();
      } catch (error) {
        diag.lastSweepError = String(error);
      }
    }

    ctx.effect(() => {
      let offProvide = () => {};
      let offList = () => {};
      try {
        offProvide = ctx.uiSession.provide({
          resolve(binding) {
            diag.provideCalls += 1;
            attach(binding);
            return {};
          },
        });
      } catch (error) {
        offProvide = () => {};
        diag.lastProvideError = String(error);
      }
      try {
        offList = services.sessions.list.subscribe(() => {
          sweep();
        });
      } catch (error) {
        offList = () => {};
        diag.lastListError = String(error);
      }
      sweep();
      return () => {
        offList();
        offProvide();
        for (const entry of Array.from(wrapped)) entry.restore();
        wrapped.clear();
      };
    }, 'new-chat-settings: submit wrappers');

    ctx.inject(['cordisInspect'], scope => scope.effect(() => scope.get('cordisInspect').register({
      manifest: {
        id: 'SessionDispatcher',
        description: 'Read-only session dispatcher status: load, wrappers, modal and last outcome; no draft text.',
        methods: [{
          name: 'status',
          description: 'Read the loaded Client version, overlay readiness, wrapped blank sessions, modal state, and the last outcome. No draft text or file names are exposed.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          outputSchema: { type: 'object', description: 'Serialized version, readiness, wrapper count, modal state, and last outcome.' },
        }],
      },
      async query(method) {
        if (method !== 'status') throw new Error('Unknown method');
        return {
          ...controller.status(),
          overlayReady,
          wrappers: wrapped.size,
          wrapCount: diag.wrapCount,
          diagnostics: diag,
          origin: globalThis.location?.origin ?? null,
          clientVersion: CLIENT_VERSION,
        };
      },
    }), 'new-chat-settings: inspect status'));

    ctx.effect(() => () => {
      try { controller.dispose(); } catch (_error) { /* best-effort */ }
      for (const entry of Array.from(wrapped)) entry.restore();
      wrapped.clear();
      overlayReady = false;
    }, 'new-chat-settings: disposal');
  }

  return {
    inject: [
      'slots', 'sessions', 'locale', 'remote', 'remote:agentPresets', 'remote:permissionPresets',
      'uiSession', 'conversation', 'workspaces', 'uiWorkspace', 'connection',
    ],
    apply,
  };
}
