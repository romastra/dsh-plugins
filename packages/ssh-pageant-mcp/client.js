/**
 * MCP servers editor, rendered as a section of this bundle's Plugins page.
 *
 * The section is registered in `plugins.detail.section` — the slot a bundle's
 * page renders after its source, unconditionally — and draws its own chrome.
 * It edits the `servers` map of the `mcp-manager` Loader row through the
 * settings domain's `configForms` service, so a write is the same supported
 * config-editor write the Settings UI performs: no YAML editing and no Host
 * restart. The manager rebuilds the affected instance on its own.
 *
 * Saving restates the whole `servers` map: the editor writes one profile
 * override for the row, so entries the bundle contributed are carried along and
 * thereafter shadow later bundle changes. The section says so, and offers
 * "restore from bundle" per entry.
 */
window.__ModuleLoader__.load({
  id: '@local/ssh-pageant-mcp',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    /** This package: the section renders only on this bundle's page. */
    const PKG = '@local/ssh-pageant-mcp';
    /** Locale namespace of the section's own strings. */
    const NS = 'local.ssh-pageant-mcp';
    /** Loader row id that owns the `servers` map; it is also the settings namespace. */
    const MANAGER_ENTRY = 'mcp-manager';
    /** Server key rules, mirrored from the manager's own pattern. */
    const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
    /** Entry fields the editor never shows: kept verbatim from the source entry. */
    const CARRIED_KEYS = ['toolCallTimeoutMs', 'startupTimeoutMs', 'closeTimeoutMs', 'reconnect'];

    const COPY = {
      en: {
        title: 'MCP servers',
        intro: 'Servers registered in the built-in MCP manager. Saves go through the supported configuration editor, survive a restart, and the manager rebuilds the affected instance by itself.',
        bake: 'A save writes the whole servers map into this profile, including the entries the bundle contributes: after that, later bundle changes no longer reach those entries. "Restore from bundle" brings back an entry\'s bundle value.',
        loading: 'Loading configuration…',
        unavailable: 'The Host does not serve the MCP manager configuration in this session.',
        readonly: 'The configuration is read-only in this session.',
        noForm: 'The servers form is unavailable on this page.',
        empty: 'No servers configured.',
        add: 'Add server',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved. The manager applies the change immediately.',
        conflict: 'The configuration changed elsewhere. Your edit is kept in the form; press Save again to replace the latest version.',
        failed: 'Could not save. Your edit is kept in the form.',
        reset: 'Reset',
        name: 'Name',
        transport: 'Transport',
        command: 'Command',
        args: 'Arguments (one per line)',
        cwd: 'Working directory',
        url: 'URL',
        enabled: 'Enabled',
        edit: 'Edit',
        remove: 'Remove',
        restore: 'Restore from bundle',
        cancel: 'Cancel',
        apply: 'Apply',
        overwrite: 'Overwrite',
        turnOn: 'Turn on',
        turnOff: 'Turn off',
        stateOff: 'off',
        inherited: 'from bundle',
        overridden: 'overridden',
        badName: 'Name must be 1-32 letters, digits, "_" or "-".',
        needCommand: 'stdio requires a command.',
        needUrl: 'HTTP transport requires an absolute http(s) URL.',
        duplicate: 'A server with this name already exists. Overwrite it, or edit the existing entry instead.',
        confirmDelete: 'Remove this entry?',
        confirmYes: 'Remove entry',
        deleteInherited: 'This entry comes from the bundle: removing the key would bring it straight back. Turn the server off to stop its tools.',
        sshWarn: 'The "ssh" server owns the mcp__ssh__* tools: turning it off hides them in every session.',
        sshOff: 'The "ssh" server is off in this draft. Saving hides its tools in every session.',
        guardInherited: 'The draft lost entries the bundle contributes. Press Reset to restore them; this map cannot be saved.',
        restored: 'Entry restored to its bundle value. Save to apply it.',
        errorTitle: 'The MCP servers editor failed.',
      },
      ru: {
        title: 'MCP-серверы',
        intro: 'Серверы, зарегистрированные в штатном менеджере MCP. Сохранение идёт через штатный редактор конфигурации, переживает перезапуск, а менеджер сам пересобирает затронутый инстанс.',
        bake: 'Сохранение записывает в профиль всю карту servers, включая записи из бандла: после этого изменения бандла до этих записей больше не доходят. «Вернуть из бандла» возвращает записи значение из бандла.',
        loading: 'Загрузка конфигурации…',
        unavailable: 'Host не отдаёт конфигурацию менеджера MCP в этой сессии.',
        readonly: 'Конфигурация доступна только для чтения в этой сессии.',
        noForm: 'Форма серверов недоступна на этой странице.',
        empty: 'Серверы не настроены.',
        add: 'Добавить сервер',
        save: 'Сохранить',
        saving: 'Сохранение…',
        saved: 'Сохранено. Менеджер применяет изменение сразу.',
        conflict: 'Конфигурация изменилась в другом месте. Правка осталась в форме; нажмите «Сохранить» ещё раз, чтобы заменить последнюю версию.',
        failed: 'Не удалось сохранить. Правка осталась в форме.',
        reset: 'Сбросить',
        name: 'Имя',
        transport: 'Транспорт',
        command: 'Команда',
        args: 'Аргументы (по одному в строке)',
        cwd: 'Рабочий каталог',
        url: 'URL',
        enabled: 'Включён',
        edit: 'Изменить',
        remove: 'Удалить',
        restore: 'Вернуть из бандла',
        cancel: 'Отмена',
        apply: 'Применить',
        overwrite: 'Перезаписать',
        turnOn: 'Включить',
        turnOff: 'Выключить',
        stateOff: 'выкл',
        inherited: 'из бандла',
        overridden: 'изменено',
        badName: 'Имя: 1-32 символа, буквы, цифры, "_" или "-".',
        needCommand: 'Для stdio нужна команда.',
        needUrl: 'Для HTTP нужен абсолютный http(s)-адрес.',
        duplicate: 'Сервер с таким именем уже есть. Перезапишите его или измените существующую запись.',
        confirmDelete: 'Удалить запись?',
        confirmYes: 'Удалить запись',
        deleteInherited: 'Запись приходит из бандла: удаление ключа сразу вернуло бы её обратно. Выключите сервер, чтобы отключить его инструменты.',
        sshWarn: 'Сервер «ssh» обслуживает инструменты mcp__ssh__*: после выключения они пропадут во всех сессиях.',
        sshOff: 'В черновике сервер «ssh» выключен. После сохранения его инструменты пропадут во всех сессиях.',
        guardInherited: 'В черновике пропали записи из бандла. Нажмите «Сбросить», чтобы вернуть их; такую карту сохранять нельзя.',
        restored: 'Запись возвращена к значению из бандла. Сохраните, чтобы применить.',
        errorTitle: 'Редактор MCP-серверов упал.',
      },
    };

    const CSS = [
      '.srv-editor{display:flex;flex-direction:column;gap:10px;margin:0;padding:0}',
      '.srv-editor h3{margin:0;font-size:1.05em}',
      '.srv-editor p{margin:0;color:var(--dsw-alias-label-secondary);font-size:.92em;line-height:1.45}',
      '.srv-list{display:flex;flex-direction:column;gap:8px}',
      '.srv-item{display:flex;flex-direction:column;gap:6px}',
      '.srv-row{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}',
      '.srv-row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.srv-name{font-weight:600;display:flex;gap:6px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}',
      '.srv-meta{color:var(--dsw-alias-label-secondary);font-size:.85em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.srv-badge{font-size:.75em;font-weight:400;padding:1px 6px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}',
      '.srv-badge.srv-off{color:var(--dsw-alias-label-warning,inherit)}',
      '.srv-editor button{font:inherit;padding:5px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.srv-editor button:disabled{opacity:.5;cursor:default}',
      '.srv-editor button.srv-danger{color:var(--dsw-alias-label-danger,#c0392b)}',
      '.srv-confirm{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;font-size:.9em}',
      '.srv-form{display:grid;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px}',
      '.srv-field{display:grid;gap:4px}',
      '.srv-field>span{font-size:.85em;color:var(--dsw-alias-label-secondary)}',
      '.srv-field input,.srv-field select,.srv-field textarea{font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.srv-field textarea{min-height:64px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
      '.srv-check{display:flex;gap:8px;align-items:center}',
      '.srv-footer{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.srv-status{margin-left:auto;font-size:.85em;color:var(--dsw-alias-label-secondary)}',
      '.srv-error{color:var(--dsw-alias-label-danger,#c0392b)}',
    ].join('');

    // ---------------------------------------------------------------- helpers

    /** @param {unknown} value @returns {string} */
    function asText(value) {
      return typeof value === 'string' ? value : '';
    }

    /** @param {unknown} value @returns {boolean} */
    function isRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    /** @param {unknown} value @returns {Record<string, unknown>} */
    function asRecord(value) {
      return isRecord(value) ? value : {};
    }

    /** Detached JSON copy: config values are plain YAML data. */
    function clone(value) {
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    /** @param {unknown} section @returns {Record<string, unknown>} */
    function serversOf(section) {
      const map = asRecord(section).servers;
      return isRecord(map) ? map : {};
    }

    /** @param {Record<string, unknown>} map @returns {string[]} */
    function sortedNames(map) {
      return Object.keys(map).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    }

    /** @param {unknown} value @returns {string[]} */
    function splitArgs(value) {
      return asText(value).split('\n').map((line) => line.trim()).filter((line) => line !== '');
    }

    /** @param {string} value @returns {boolean} */
    function isHttpUrl(value) {
      if (!/^https?:\/\//i.test(value)) return false;
      try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch (_error) {
        return false;
      }
    }

    /** One-line description of an entry: its URL, or its command with arguments. */
    function entrySummary(entry) {
      if (entry.transport === 'streamable-http') return asText(entry.url);
      const args = Array.isArray(entry.args) ? entry.args.map((arg) => asText(arg)).filter(Boolean) : [];
      return [asText(entry.command), args.join(' ')].filter(Boolean).join(' ');
    }

    // ------------------------------------------------------------ composition

    /**
     * Keeps one faulty section from taking the Plugins page down: an error in
     * this editor renders inside the section itself.
     */
    class SectionBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { message: '' };
      }

      static getDerivedStateFromError(error) {
        return { message: asText(error && error.message) || 'error' };
      }

      render() {
        if (this.state.message === '') return this.props.children;
        const t = this.props.t;
        return h('section', { className: 'srv-editor', 'aria-live': 'assertive' },
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('h3', null, t('title')),
          h('p', { className: 'srv-error', role: 'alert' }, t('errorTitle') + ' ' + this.state.message));
      }
    }

    /** Owner props: the page's subject, the injected form, and the bound translator. */
    function ServersSection(props) {
      const subject = props.subject;
      if (!subject || subject.kind !== 'bundle' || !subject.pkg || subject.pkg.name !== PKG) return null;
      const t = typeof props.t === 'function' ? props.t : (key) => key;
      return h(SectionBoundary, { t }, h(ServersEditor, { form: props.settingsForm, t }));
    }

    /** Renders the unavailable state when the Host serves no form for the namespace. */
    function ServersEditor(props) {
      if (!props.form || typeof props.form.getSnapshot !== 'function') {
        return h('section', { className: 'srv-editor' },
          h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
          h('h3', null, props.t('title')),
          h('p', { className: 'srv-error', role: 'status' }, props.t('noForm')));
      }
      return h(ServersBody, { form: props.form, t: props.t });
    }

    function ServersBody(props) {
      const { form, t } = props;
      const snapshot = React.useSyncExternalStore(
        React.useCallback((listener) => form.subscribe(listener), [form]),
        React.useCallback(() => form.getSnapshot(), [form]),
      );
      /** Pending edit of the whole servers map; null while the form mirrors the Host. */
      const [draft, setDraft] = React.useState(null);
      /** The entry form being filled: `{ mode, name, transport, command, args, cwd, url, enabled }`. */
      const [editor, setEditor] = React.useState(null);
      /** Name the add form would overwrite, awaiting explicit confirmation. */
      const [duplicate, setDuplicate] = React.useState(null);
      /** Name of the row whose removal is being confirmed. */
      const [pendingDelete, setPendingDelete] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState('');
      const [problem, setProblem] = React.useState('');

      const ready = snapshot.status === 'ready';
      const writable = snapshot.writable === true;
      const effective = serversOf(snapshot.value);
      const baseServers = serversOf(snapshot.base);
      const userServers = serversOf(snapshot.user);
      const servers = draft === null ? effective : draft.servers;
      const names = sortedNames(servers);
      const dirty = draft !== null;
      const locked = busy || !ready || !writable;
      const statusText = problem !== '' ? problem : notice === '' ? '' : t(notice);

      /** Replace the draft map, fencing it to the revision the edit started from. */
      const update = (map) => {
        setDraft({ servers: map, fence: draft === null ? snapshot.revision : draft.fence });
        setNotice('');
        setProblem('');
      };

      const writeEntry = (name, entry) => {
        const map = Object.assign({}, servers);
        map[name] = entry;
        update(map);
      };

      const toggleEntry = (name) => {
        const entry = asRecord(servers[name]);
        const enabled = entry.enabled === false;
        writeEntry(name, Object.assign({}, entry, { enabled }));
        if (!enabled && name === 'ssh') setNotice('sshOff');
      };

      const beginAdd = () => {
        setEditor({ mode: 'add', name: '', transport: 'stdio', command: '', args: '', cwd: '', url: '', enabled: true });
        setDuplicate(null);
        setProblem('');
      };

      const beginEdit = (name) => {
        const entry = asRecord(servers[name]);
        setEditor({
          mode: 'edit',
          name,
          transport: entry.transport === 'streamable-http' ? 'streamable-http' : 'stdio',
          command: asText(entry.command),
          args: Array.isArray(entry.args) ? entry.args.map((arg) => asText(arg)).join('\n') : '',
          cwd: asText(entry.cwd),
          url: asText(entry.url),
          enabled: entry.enabled !== false,
        });
        setDuplicate(null);
        setProblem('');
      };

      const changeEditor = (patch) => {
        setEditor(Object.assign({}, editor, patch));
        setDuplicate(null);
      };

      /** Validate the entry form and fold it into the draft map; `force` accepts an existing name. */
      const applyEditor = (force) => {
        const name = asText(editor.name).trim();
        if (!NAME_RE.test(name)) {
          setProblem(t('badName'));
          return;
        }
        if (editor.mode === 'add' && Object.hasOwn(servers, name) && force !== true) {
          setDuplicate(name);
          setProblem(t('duplicate'));
          return;
        }
        const previous = asRecord(servers[name]);
        let entry;
        if (editor.transport === 'stdio') {
          const command = asText(editor.command).trim();
          if (command === '') {
            setProblem(t('needCommand'));
            return;
          }
          entry = {
            transport: 'stdio',
            command,
            args: splitArgs(editor.args),
            cwd: asText(editor.cwd).trim(),
            env: asRecord(previous.env),
            url: '',
            headers: {},
          };
        } else {
          const url = asText(editor.url).trim();
          if (!isHttpUrl(url)) {
            setProblem(t('needUrl'));
            return;
          }
          entry = {
            transport: 'streamable-http',
            url,
            headers: asRecord(previous.headers),
            command: '',
            args: [],
            cwd: '',
            env: {},
          };
        }
        entry.enabled = editor.enabled !== false;
        for (const key of CARRIED_KEYS) {
          if (previous[key] !== undefined) entry[key] = clone(previous[key]);
        }
        writeEntry(name, entry);
        setEditor(null);
        setDuplicate(null);
        setProblem('');
      };

      /** Put one entry back to the value the bundle (or the profile default) provides. */
      const restoreEntry = (name) => {
        writeEntry(name, clone(baseServers[name]));
        setNotice('restored');
      };

      const removeEntry = (name) => {
        const map = Object.assign({}, servers);
        delete map[name];
        update(map);
        setPendingDelete(null);
      };

      const save = async () => {
        if (draft === null) return;
        const lost = Object.keys(baseServers).filter((name) => !Object.hasOwn(draft.servers, name));
        if (lost.length > 0) {
          setProblem(t('guardInherited'));
          return;
        }
        setBusy(true);
        setNotice('');
        setProblem('');
        try {
          const accepted = await form.mutate(
            [{ op: 'set', path: ['servers'], value: clone(draft.servers) }],
            draft.fence,
          );
          if (!accepted) {
            setDraft({ servers: draft.servers, fence: form.getSnapshot().revision });
            setNotice('conflict');
            return;
          }
          setDraft(null);
          setNotice('saved');
        } catch (failure) {
          setDraft({ servers: draft.servers, fence: form.getSnapshot().revision });
          setProblem(asText(failure && failure.message) || t('failed'));
        } finally {
          setBusy(false);
        }
      };

      const reset = () => {
        setDraft(null);
        setEditor(null);
        setDuplicate(null);
        setPendingDelete(null);
        setNotice('');
        setProblem('');
      };

      // ----------------------------------------------------------------- rows

      const rows = names.map((name) => {
        const entry = asRecord(servers[name]);
        const inherited = Object.hasOwn(baseServers, name);
        const overridden = Object.hasOwn(userServers, name);
        const summary = entrySummary(entry);
        const off = entry.enabled === false;
        return h('div', { className: 'srv-item', key: name },
          h('div', { className: 'srv-row' },
            h('div', { className: 'srv-row-main' },
              h('div', { className: 'srv-name' },
                name,
                h('span', { className: 'srv-badge' }, entry.transport === 'streamable-http' ? 'http' : 'stdio'),
                off ? h('span', { className: 'srv-badge srv-off' }, t('stateOff')) : null,
                inherited ? h('span', { className: 'srv-badge' }, t('inherited')) : null,
                inherited && overridden ? h('span', { className: 'srv-badge' }, t('overridden')) : null),
              h('div', { className: 'srv-meta', title: summary }, summary === '' ? '—' : summary)),
            h('button', {
              type: 'button',
              disabled: locked,
              'aria-label': t(off ? 'turnOn' : 'turnOff') + ': ' + name,
              onClick: () => toggleEntry(name),
            }, t(off ? 'turnOn' : 'turnOff')),
            h('button', {
              type: 'button',
              disabled: locked,
              'aria-label': t('edit') + ': ' + name,
              onClick: () => beginEdit(name),
            }, t('edit')),
            inherited && overridden
              ? h('button', {
                type: 'button',
                disabled: locked,
                'aria-label': t('restore') + ': ' + name,
                onClick: () => restoreEntry(name),
              }, t('restore'))
              : null,
            inherited
              ? h('button', {
                type: 'button',
                className: 'srv-danger',
                disabled: true,
                'aria-label': t('deleteInherited'),
                title: t('deleteInherited'),
              }, t('remove'))
              : h('button', {
                type: 'button',
                className: 'srv-danger',
                disabled: locked,
                'aria-label': t('remove') + ': ' + name,
                onClick: () => { setPendingDelete(name); setProblem(''); },
              }, t('remove'))),
          pendingDelete === name
            ? h('div', { className: 'srv-confirm', role: 'group', 'aria-label': t('confirmDelete') },
              h('span', null, t('confirmDelete') + ' ' + name + (name === 'ssh' ? ' — ' + t('sshWarn') : '')),
              h('button', { type: 'button', className: 'srv-danger', disabled: locked, onClick: () => removeEntry(name) }, t('confirmYes')),
              h('button', { type: 'button', disabled: busy, onClick: () => setPendingDelete(null) }, t('cancel')))
            : null);
      });

      // --------------------------------------------------------------- editor

      const editorNode = editor === null ? null : h('div', {
        className: 'srv-form',
        role: 'group',
        'aria-label': t(editor.mode === 'add' ? 'add' : 'edit'),
      },
        h('label', { className: 'srv-field' },
          h('span', null, t('name')),
          h('input', {
            value: editor.name,
            disabled: busy || editor.mode === 'edit',
            autoComplete: 'off',
            spellCheck: false,
            onChange: (event) => changeEditor({ name: event.target.value }),
          })),
        h('label', { className: 'srv-field' },
          h('span', null, t('transport')),
          h('select', {
            value: editor.transport,
            disabled: busy,
            onChange: (event) => changeEditor({ transport: event.target.value }),
          },
          h('option', { value: 'stdio' }, 'stdio'),
          h('option', { value: 'streamable-http' }, 'streamable-http'))),
        editor.transport === 'stdio'
          ? h(React.Fragment, null,
            h('label', { className: 'srv-field' },
              h('span', null, t('command')),
              h('input', {
                value: editor.command,
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: (event) => changeEditor({ command: event.target.value }),
              })),
            h('label', { className: 'srv-field' },
              h('span', null, t('args')),
              h('textarea', {
                value: editor.args,
                disabled: busy,
                spellCheck: false,
                onChange: (event) => changeEditor({ args: event.target.value }),
              })),
            h('label', { className: 'srv-field' },
              h('span', null, t('cwd')),
              h('input', {
                value: editor.cwd,
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: (event) => changeEditor({ cwd: event.target.value }),
              })))
          : h('label', { className: 'srv-field' },
            h('span', null, t('url')),
            h('input', {
              value: editor.url,
              disabled: busy,
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => changeEditor({ url: event.target.value }),
            })),
        h('label', { className: 'srv-check' },
          h('input', {
            type: 'checkbox',
            checked: editor.enabled !== false,
            disabled: busy,
            onChange: (event) => changeEditor({ enabled: event.target.checked }),
          }),
          h('span', null, t('enabled'))),
        h('div', { className: 'srv-footer' },
          h('button', { type: 'button', disabled: busy, onClick: () => applyEditor(false) }, t('apply')),
          h('button', {
            type: 'button',
            disabled: busy,
            onClick: () => { setEditor(null); setDuplicate(null); setProblem(''); },
          }, t('cancel'))),
        duplicate === null ? null : h('div', { className: 'srv-confirm', role: 'group', 'aria-label': t('duplicate') },
          h('span', null, t('duplicate')),
          h('button', { type: 'button', disabled: busy, onClick: () => applyEditor(true) }, t('overwrite')),
          h('button', { type: 'button', disabled: busy, onClick: () => { setDuplicate(null); setProblem(''); } }, t('cancel'))));

      return h('section', { className: 'srv-editor', 'data-ssh-pageant-mcp-servers': '' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('h3', null, t('title')),
        h('p', null, t('intro')),
        h('p', null, t('bake')),
        ready ? null : h('p', { role: 'status' }, t(snapshot.status === 'unavailable' ? 'unavailable' : 'loading')),
        ready && !writable ? h('p', { className: 'srv-error', role: 'status' }, t('readonly')) : null,
        ready && names.length === 0 ? h('p', null, t('empty')) : null,
        h('div', { className: 'srv-list' }, rows),
        editorNode,
        h('div', { className: 'srv-footer' },
          h('button', { type: 'button', disabled: locked || editor !== null, onClick: beginAdd }, t('add')),
          h('button', { type: 'button', disabled: locked || !dirty || editor !== null, onClick: save }, t(busy ? 'saving' : 'save')),
          h('button', { type: 'button', disabled: busy || (!dirty && editor === null), onClick: reset }, t('reset')),
          h('span', {
            className: 'srv-status' + (problem === '' ? '' : ' srv-error'),
            role: 'status',
            'aria-live': 'polite',
          }, statusText)));
    }

    return {
      inject: ['configForms', 'slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(COPY)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict));
        }
        const form = ctx.configForms.get(MANAGER_ENTRY);
        // The registration follows the Host: without a served `mcp-manager`
        // namespace this deployment shows no trace of the section.
        ctx.effect(() => ctx.configForms.whileServed([MANAGER_ENTRY], () => ctx.slots.inject(
          'plugins.detail.section',
          () => ctx.slots.register(
            {
              name: 'plugins.detail.section',
              id: NS + ':servers',
              locale: NS,
              inject: () => ({ settingsForm: form }),
            },
            ServersSection,
          ),
        )));
      },
    };
  },
});
