window.__ModuleLoader__.load({
  id: '@local/composer-placeholder',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    // Inline chain slot the built-in composer renders for an empty, editable
    // draft: `renderSlotChain('conversation.input.placeholder', { sessionId },
    // { fallback: placeholderText })` (DSH 0.3.0 DraftEditor). The owner passes
    // only the Session id; an elected entry renders its `matched` value inline
    // and the built-in localized hint stays the fallback when every selector
    // declines.
    const SLOT = 'conversation.input.placeholder';
    const NS = 'local.composer-placeholder';
    const DEFAULT = 'msg or task; / for cmd; @ for file or sess';
    const COPY = {
      en: { title: 'Composer placeholder', field: 'Placeholder text', help: 'Shown when the composer is empty. An empty value shows the built-in prompt instead. Saved for all browsers in this profile; drafts and command hints are unchanged.', save: 'Save', saving: 'Saving…', saved: 'Saved', error: 'Could not save. Your text is still in this form. Check the connection, then save again to replace the latest saved value.', loading: 'Loading settings…', unavailable: 'Settings are unavailable.' },
      ru: { title: 'Подсказка composer', field: 'Текст плейсхолдера', help: 'Показывается в пустом поле ввода. Пустое значение оставляет встроенную подсказку. Настройка общая для всех браузеров этого профиля; черновики и подсказки команд не изменяются.', save: 'Сохранить', saving: 'Сохранение…', saved: 'Сохранено', error: 'Не удалось сохранить. Введённый текст остаётся в этой форме. Проверьте соединение и нажмите «Сохранить» ещё раз, чтобы заменить последнее сохранённое значение.', loading: 'Загрузка настроек…', unavailable: 'Настройки недоступны.' },
    };
    // Elected once per configured text: the selector carries the text as its
    // `matched` value, so the inline component only renders it. Matching every
    // Session (the plugin is global); a missing Session id declines.
    function Placeholder({ matched }) {
      return matched;
    }
    return {
      inject: ['configForms', 'slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(COPY)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict));
        }
        const t = ctx.locale.bind(NS);
        const form = ctx.configForms.get('composer-placeholder');
        // Wait for the composer to declare the slot; the declared lifetime owns
        // the occupant and the configuration subscription.
        ctx.slots.inject(SLOT, () => {
          let active = null; // registered text, null when the plugin does not intervene
          let dispose = null;
          const effectiveText = () => {
            const state = form.getSnapshot();
            if (state.status !== 'ready' || typeof state.value?.placeholder !== 'string') return null;
            // An empty configuration value must not take the hint over: the
            // built-in localized prompt stays the owner fallback.
            return state.value.placeholder === '' ? null : state.value.placeholder;
          };
          const sync = () => {
            const next = effectiveText();
            if (next === active) return;
            if (dispose !== null) dispose();
            dispose = null;
            active = next;
            if (next === null) return;
            dispose = ctx.slots.register({
              name: SLOT,
              select: owner => typeof owner?.sessionId === 'string' && owner.sessionId !== '' ? next : null,
            }, Placeholder);
          };
          const unsubscribe = form.subscribe(sync);
          sync();
          return () => {
            unsubscribe();
            if (dispose !== null) dispose();
            dispose = null;
            active = null;
          };
        });

        function Settings() {
          React.useSyncExternalStore(fn => ctx.locale.subscribe(fn), () => ctx.locale.getSnapshot());
          const state = React.useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot());
          const [draft, setDraft] = React.useState(null);
          const [revision, setRevision] = React.useState(undefined);
          const [pending, setPending] = React.useState(false);
          const [notice, setNotice] = React.useState('');
          const id = React.useId();
          const ready = state.status === 'ready';
          const value = draft ?? state.value?.placeholder ?? '';
          async function save(event) {
            event.preventDefault();
            if (pending || !ready || !state.writable) return;
            setPending(true);
            setNotice('');
            try {
              const ok = await form.mutate([{ op: 'set', path: ['placeholder'], value }], revision ?? state.revision);
              if (ok) { setDraft(null); setRevision(undefined); setNotice('saved'); }
              else { setRevision(form.getSnapshot().revision); setNotice('error'); }
            } catch { setRevision(form.getSnapshot().revision); setNotice('error'); }
            finally { setPending(false); }
          }
          const control = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', font: 'inherit' };
          return h('form', { onSubmit: save, style: { maxWidth: 640, padding: 24, color: 'var(--dsw-alias-label-primary)', fontSize: 14 } },
            h('h2', { style: { fontSize: 18, margin: '0 0 20px' } }, t('title')),
            h('label', { htmlFor: id, style: { display: 'block', marginBottom: 8 } }, t('field')),
            h('textarea', { id, rows: 3, value, disabled: !ready || !state.writable || pending, 'aria-describedby': `${id}-help`, style: { ...control, resize: 'vertical' }, onChange: event => {
              if (draft === null) setRevision(state.revision);
              setDraft(event.target.value); setNotice('');
            } }),
            h('p', { id: `${id}-help`, style: { color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 } }, t('help')),
            h('button', { type: 'submit', disabled: !ready || !state.writable || pending || draft === null, style: { ...control, width: 'auto', cursor: 'pointer', opacity: !ready || !state.writable || pending || draft === null ? 0.5 : 1 } }, t(pending ? 'saving' : 'save')),
            h('p', { role: 'status', 'aria-live': 'polite' }, notice ? t(notice) : !ready || !state.writable ? t(state.status === 'loading' ? 'loading' : 'unavailable') : ''),
          );
        }
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: '@local/composer-placeholder' }, Settings));
      },
    };
  },
});
