const { Plugin, MarkdownRenderer, MarkdownRenderChild, MarkdownView, Modal, Notice, Scope, TFile } = require("obsidian");
const { keymap, EditorView } = require("@codemirror/view");
const { Prec } = require("@codemirror/state");

const LABEL_LINE = /^===\s+(.+?)\s*$/; // строка вида "=== Подпись" начинает новую версию

// Убирает пустые строки в начале и конце, отступы внутри текста не трогает
const trimBlank = (text) => text.replace(/^(\s*\n)+/, "").replace(/\s+$/, "");
const normalize = (text) => text.replace(/\r/g, "").replace(/\s+$/, "");

function parse(source) {
  const preamble = [];
  const versions = [];
  for (const line of source.replace(/\r/g, "").split("\n")) {
    const match = line.match(LABEL_LINE);
    if (match) versions.push({ label: match[1], lines: [] });
    else if (versions.length) versions[versions.length - 1].lines.push(line);
    else preamble.push(line);
  }
  return {
    preamble: trimBlank(preamble.join("\n")),
    versions: versions.map((v) => ({ label: v.label, text: trimBlank(v.lines.join("\n")) })),
  };
}

function serialize(preamble, versions) {
  const parts = versions.map((v) => "=== " + v.label + "\n" + v.text);
  if (preamble) parts.unshift(preamble);
  return parts.join("\n\n");
}

// Находит в заметке блок versions с ровно таким содержимым, ближайший к строке hint
function locate(lines, source, hint) {
  let best = null;
  for (let start = 0; start < lines.length; start++) {
    const open = lines[start].match(/^(`{3,}|~{3,})\s*versions\s*$/);
    if (!open) continue;
    const close = new RegExp("^" + open[1][0] + "{" + open[1].length + ",}\\s*$");
    let end = start + 1;
    while (end < lines.length && !close.test(lines[end])) end++;
    if (end >= lines.length) continue;
    if (normalize(lines.slice(start + 1, end).join("\n")) !== normalize(source)) continue;
    if (!best || Math.abs(start - hint) < Math.abs(best.start - hint)) best = { start, end, fence: open[1] };
  }
  return best;
}

// Собирает блок заново; кавычек снаружи всегда больше, чем внутри
function buildBlock(body, fence) {
  const char = fence[0];
  const inner = body.match(new RegExp("^\\s*" + char + "{3,}", "gm")) || [];
  const length = Math.max(fence.length, ...inner.map((s) => s.trim().length + 1));
  const marks = char.repeat(length);
  return [marks + "versions", ...body.split("\n"), marks];
}

// ---------- Родной редактор Obsidian (внутреннее API, может сломаться после обновления) ----------
// Приём взят из плагина TaskNotes (MIT, © 2025 Callum Alpass), он же опирается на пример Fevol

// Класс редактора Obsidian наружу не отдаёт, поэтому достаём его из временной встройки
function findEditorClass(app, file) {
  const widget = app.embedRegistry.embedByExtension.md({ app, containerEl: createDiv() }, file, "");
  try {
    widget.editable = true;
    widget.showEditor();
    return Object.getPrototypeOf(Object.getPrototypeOf(widget.editMode)).constructor;
  } finally {
    widget.editMode?.destroy();
    widget.unload();
  }
}

// Не даёт Obsidian вернуть фокус самой заметке, пока курсор внутри box. Возвращает функцию отмены
function keepFocus(workspace, box) {
  const hadOwn = Object.prototype.hasOwnProperty.call(workspace, "setActiveLeaf");
  const setActiveLeaf = workspace.setActiveLeaf;
  const guarded = function (leaf, ...rest) {
    if (box.contains(box.ownerDocument.activeElement) && leaf?.view?.containerEl?.contains(box)) return;
    return setActiveLeaf.call(this, leaf, ...rest);
  };
  workspace.setActiveLeaf = guarded;
  return () => {
    if (workspace.setActiveLeaf !== guarded) return;
    if (hadOwn) workspace.setActiveLeaf = setActiveLeaf;
    else delete workspace.setActiveLeaf;
  };
}

// Ставит редактор в box. onChange вызывается при любом изменении текста
function createEditor(app, EditorClass, box, file, value, onChange) {
  const { workspace } = app;
  // Так редактор «представляется» Obsidian, чтобы команды и горячие клавиши шли в него
  const info = {
    app, file, editor: null, editMode: null, hoverPopover: null,
    getMode: () => "source",
    onMarkdownScroll() {}, syncScroll() {}, showSearch() {},
  };
  // Esc и Ctrl+Enter убирают курсор из блока, а уход курсора сохраняет текст
  const leave = () => {
    window.setTimeout(() => box.contains(box.ownerDocument.activeElement) && box.ownerDocument.activeElement.blur());
    return true;
  };
  let menuClosed = false; // Esc, закрывший меню, не должен заодно закончить правку

  class VersionEditor extends EditorClass {
    buildLocalExtensions() {
      const keys = [{ key: "Mod-Enter", run: leave }];
      // В режиме Vim клавиша Esc нужна самому редактору
      if (!app.vault.getConfig?.("vimMode")) keys.push({ key: "Escape", run: () => menuClosed || leave() });
      return [
        ...super.buildLocalExtensions(),
        Prec.highest(keymap.of(keys)),
        // Чекбокс можно щёлкнуть без курсора в редакторе: тогда ухода фокуса не будет
        EditorView.updateListener.of((update) => update.docChanged && onChange()),
      ];
    }
  }

  const view = new VersionEditor(app, box, info);
  info.editMode = view;
  info.editor = view.editor;
  view.load();
  view.set(value);

  const scope = new Scope(app.scope);
  scope.register(["Mod"], "Enter", () => true); // не открывать ссылку, а отдать клавиши редактору
  let unguard = null;
  const unfocus = () => {
    app.keymap.popScope(scope);
    unguard?.();
    unguard = null;
  };
  box.addEventListener("focusin", () => {
    app.keymap.popScope(scope);
    app.keymap.pushScope(scope);
    workspace.activeEditor = info;
    // Перехват только на время, пока курсор здесь: редакторов в заметке может быть много
    unguard ??= keepFocus(workspace, box);
  });
  box.addEventListener("focusout", unfocus);

  const menuRef = workspace.on("editor-menu", (menu, editor) => {
    if (editor !== view.editor) return;
    menu.onHide(() => {
      menuClosed = true;
      window.setTimeout(() => (menuClosed = false));
    });
  });

  // Команды снова идут в заметку
  const release = () => {
    unfocus();
    // Только сброс: присвоить обратно обычную заметку Obsidian не даёт (молча игнорирует).
    // После null он сам берёт открытую заметку
    if (workspace.activeEditor === info) workspace.activeEditor = null;
  };

  return {
    native: true,
    value: () => view.editor.getValue(),
    focus: () => view.editor.focus(),
    release,
    destroy() {
      release();
      workspace.offref(menuRef);
      view.unload();
      view.destroy();
    },
  };
}

// Запасное поле на случай, если родной редактор не открылся
function createTextarea(app, box, value) {
  const area = box.createEl("textarea", { cls: "vs-editor" });
  area.value = value;
  const fit = () => {
    area.style.height = "auto";
    area.style.height = area.scrollHeight + 2 + "px";
  };
  area.addEventListener("input", fit);
  area.addEventListener("keydown", (e) => {
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      area.blur();
    }
  });
  // Область клавиш без родителя: горячие клавиши Obsidian не меняют заметку вне блока
  const scope = new Scope();
  const release = () => app.keymap.popScope(scope);
  area.addEventListener("focus", () => {
    release();
    app.keymap.pushScope(scope);
  });
  area.addEventListener("blur", release);
  fit();
  return { native: false, value: () => area.value, focus: () => area.focus(), release, destroy: release };
}

// Не даёт Obsidian перехватывать щелчки и клавиши внутри поля
function isolate(field, native) {
  const types = ["dblclick", "keydown", "paste", "cut", "copy", "drop"];
  // Щелчки из родного редактора должны доходить до окна: по ним Obsidian закрывает свои меню
  if (!native) types.push("mousedown", "click", "contextmenu");
  for (const type of types) field.addEventListener(type, (e) => e.stopPropagation());
}

// Уводит курсор заметки к блоку. Иначе после записи заметка прокручивается туда, где он стоял.
// Внутрь блока ставить нельзя: Live Preview покажет вместо него код
function parkCursor(editor, start, end) {
  const free = (line) => line >= 0 && line < editor.lineCount() && !/^\s*(`{3}|~{3})/.test(editor.getLine(line));
  if (free(end + 1)) editor.setCursor({ line: end + 1, ch: 0 });
  else if (free(start - 1)) editor.setCursor({ line: start - 1, ch: editor.getLine(start - 1).length });
}

// Ближайший прокручиваемый предок: в режиме чтения и в Live Preview он разный
function findScroller(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

class TextModal extends Modal {
  constructor(app, { title, value, onSave, onClosed }) {
    super(app);
    Object.assign(this, { heading: title, value, onSave, onClosed });
  }

  onOpen() {
    this.titleEl.setText(this.heading);
    const field = this.contentEl.createEl("input", { cls: "vs-field" });
    field.value = this.value;
    this.field = field;

    const buttons = this.contentEl.createDiv({ cls: "vs-buttons" });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    const save = buttons.createEl("button", { text: "Save", cls: "mod-cta" });
    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", () => { this.confirmed = true; this.close(); });
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.confirmed = true;
        this.close();
      }
    });
    field.focus();
  }

  onClose() {
    if (this.confirmed) this.onSave(this.field.value);
    this.contentEl.empty();
    this.onClosed?.();
  }
}

class ConfirmModal extends Modal {
  constructor(app, text, onYes, onClosed) {
    super(app);
    Object.assign(this, { text, onYes, onClosed });
  }

  onOpen() {
    this.titleEl.setText(this.text);
    const buttons = this.contentEl.createDiv({ cls: "vs-buttons" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    buttons.createEl("button", { text: "Delete", cls: "mod-warning" }).addEventListener("click", () => {
      this.close();
      this.onYes();
    });
  }

  onClose() {
    this.onClosed?.();
  }
}

module.exports = class CharacterTrackerPlugin extends Plugin {
  onload() {
    // Какая версия открыта в каждом блоке (помнится, пока Obsidian запущен)
    this.opened = new Map();
    // Высота блока перед записью: пересозданный блок держит место, и экран не прыгает
    this.heights = new Map();

    this.registerMarkdownCodeBlockProcessor("versions", (source, el, ctx) => this.renderBlock(source, el, ctx));

    this.addCommand({
      id: "insert-versions-block",
      name: "Insert versions block",
      editorCallback: (editor) => {
        // Внутри версии блок вставить нельзя: строки "===" разрезали бы её
        if (activeDocument.activeElement?.closest(".vs-root")) {
          new Notice("Click in the note outside the versions block first.");
          return;
        }
        const start = editor.getCursor("from").ch > 0 ? "\n" : "";
        editor.replaceSelection(start + "````versions\n=== Stage 1\nFirst version\n\n=== Stage 2\nSecond version\n````\n");
      },
    });
  }

  createNativeEditor(box, path, value, onChange) {
    const found = this.app.vault.getAbstractFileByPath(path);
    const file = found instanceof TFile && found.extension === "md" ? found : this.app.vault.getMarkdownFiles()[0];
    this.editorClass ??= findEditorClass(this.app, file);
    return createEditor(this.app, this.editorClass, box, file, value, onChange);
  }

  // Заменяет содержимое блока в заметке. Возвращает false, если блок не найден.
  async writeBlock(path, oldSource, newSource, hint, park) {
    const replace = (data) => {
      const eol = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = data.split(/\r?\n/);
      const found = locate(lines, oldSource, hint);
      if (!found) return null;
      return { lines, eol, found, block: buildBlock(newSource, found.fence) };
    };

    // Открытый редактор меняем напрямую: так работает отмена Ctrl+Z
    const view = this.app.workspace
      .getLeavesOfType("markdown")
      .map((leaf) => leaf.view)
      .find((v) => v instanceof MarkdownView && v.file && v.file.path === path && v.getMode() === "source");
    if (view) {
      const r = replace(view.editor.getValue());
      if (!r) return false;
      view.editor.replaceRange(
        r.block.join("\n"),
        { line: r.found.start, ch: 0 },
        { line: r.found.end, ch: r.lines[r.found.end].length }
      );
      if (park) parkCursor(view.editor, r.found.start, r.found.start + r.block.length - 1);
      return true;
    }

    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file) return false;
    let done = false;
    await this.app.vault.process(file, (data) => {
      const r = replace(data);
      if (!r) return data;
      done = true;
      r.lines.splice(r.found.start, r.found.end - r.found.start + 1, ...r.block);
      return r.lines.join(r.eol);
    });
    return done;
  }

  renderBlock(initialSource, el, ctx) {
    let source = normalize(initialSource);
    let { preamble, versions } = parse(source);
    if (!versions.length) {
      el.createDiv({ text: "No versions yet. Start one with a line: === Label" });
      return;
    }

    const keyOf = (s) => ctx.sourcePath + "|" + s;
    let current = Math.min(this.opened.get(keyOf(source)) || 0, versions.length - 1);

    const root = el.createDiv({ cls: "vs-root" });
    const content = root.createDiv({ cls: "vs-content" });
    const nav = root.createDiv({ cls: "vs-nav" });
    const tools = root.createDiv({ cls: "vs-tools" });

    const owner = new MarkdownRenderChild(root);
    ctx.addChild(owner);
    let child = null;

    let live = false; // блок стоит в Live Preview: вместо текста всегда редактор
    let alive = true;
    let editor = null;
    let renaming = null; // открытое поле названия
    let refused = null; // текст, о котором уже предупредили, что он не сохранён

    const prev = nav.createEl("button", { cls: "vs-arrow", text: "‹", attr: { "aria-label": "Previous version" } });
    const track = nav.createDiv({ cls: "vs-track" });
    const next = nav.createEl("button", { cls: "vs-arrow", text: "›", attr: { "aria-label": "Next version" } });

    let lastHint = 0; // при закрытии блока номер строки уже не узнать
    const hintLine = () => {
      const info = ctx.getSectionInfo(el);
      if (info) lastHint = info.lineStart;
      return lastHint;
    };

    const clean = (text) => trimBlank(text.replace(/\r/g, ""));
    const splits = (text) => text.split("\n").some((line) => LABEL_LINE.test(line));

    // Набранное в редакторе, если оно отличается от записанного, иначе null
    const typedText = () => {
      if (!editor) return null;
      const raw = editor.value();
      return clean(raw) === versions[current].text ? null : raw;
    };

    // Список версий вместе с набранным текстом. null: записывать его нельзя
    const collect = () => {
      const list = versions.slice();
      const typed = typedText();
      if (typed === null) return { list, typed };
      const text = clean(typed);
      if (splits(text)) {
        new Notice("A line starting with === would split the version. Remove it to save.");
        return null;
      }
      list[current] = { label: list[current].label, text };
      return { list, typed };
    };

    const unmount = () => {
      if (!editor) return;
      const old = editor;
      editor = null;
      old.destroy();
    };

    // Единственное место, откуда идёт запись в заметку.
    // park: перенести курсор заметки к блоку. Не нужно, когда его только что поставили щелчком в тексте заметки
    const save = async (list, index, hint, typed, park = true) => {
      const scroller = findScroller(root);
      const scrollTop = scroller?.scrollTop;
      const keepScroll = () => { if (scroller) scroller.scrollTop = scrollTop; };
      const newSource = normalize(serialize(preamble, list));
      const before = { source, versions, current };
      this.opened.set(keyOf(newSource), index);
      const height = content.offsetHeight;
      if (height) {
        this.heights.set(keyOf(newSource), height);
        content.style.minHeight = height + "px";
      }
      // Редактор убирается до записи: запись пересоздаёт блок, и он не должен сохранить то же дважды
      unmount();
      source = newSource;
      versions = list;
      current = index;
      const written = this.writeBlock(ctx.sourcePath, before.source, newSource, hint, park);
      // Obsidian прокручивает заметку не сразу, поэтому возвращаем место и через два кадра
      const win = root.ownerDocument.defaultView;
      keepScroll();
      win.requestAnimationFrame(() => win.requestAnimationFrame(keepScroll));
      if (await written) {
        if (alive) draw();
        return;
      }
      ({ source, versions, current } = before);
      if (typed !== null) await navigator.clipboard.writeText(typed);
      new Notice(
        "Could not save: the block has changed, or it is inside a list or quote." +
          (typed !== null ? " Your text was copied to the clipboard." : "")
      );
      if (alive) draw();
    };

    // Сохраняет набранное, когда курсор ушёл из блока
    const settle = () => {
      if (!alive || !editor) return;
      const doc = root.ownerDocument;
      // Фокус может уйти в меню, окно или подсказку: тогда правка не заканчивается
      if (root.contains(doc.activeElement)) return;
      if (doc.querySelector(".menu, .modal-container, .suggestion-container, .prompt")) return;
      editor.release();
      const typed = typedText();
      if (typed === null || typed === refused) return;
      const result = collect();
      if (!result) {
        refused = typed;
        return;
      }
      // Фокус в тексте этой же заметки: пользователь сам выбрал, где стоять курсору.
      // После Esc, Ctrl+Enter или ухода в другое место курсор остался бы на старой строке, и экран дёргался бы
      const inNote = doc.activeElement?.closest(".cm-content")?.contains(root);
      save(result.list, current, hintLine(), result.typed, !inNote);
    };
    const settleSoon = () => window.setTimeout(settle);
    root.addEventListener("focusin", hintLine);
    root.addEventListener("focusout", settleSoon);

    // Переход на версию; набранное перед этим сохраняется
    const go = (i) => {
      const target = Math.max(0, Math.min(i, versions.length - 1));
      if (renaming) return renaming.finish(false, target);
      if (target === current) return;
      const scroller = findScroller(root);
      const scrollTop = scroller?.scrollTop;
      if (typedText() === null) {
        show(target);
      } else {
        const result = collect();
        if (!result) return;
        save(result.list, target, hintLine(), result.typed);
      }
      if (scroller) scroller.scrollTop = scrollTop;
    };

    const move = (from, to) => {
      if (to < 0 || to >= versions.length || from === to) return;
      const result = collect();
      if (!result) return;
      result.list.splice(to, 0, ...result.list.splice(from, 1));
      save(result.list, to, hintLine(), result.typed);
    };

    const askName = (title, value, onName) =>
      new TextModal(this.app, {
        title,
        value,
        onSave: (text) => {
          const name = text.trim();
          if (name) onName(name);
        },
        onClosed: settleSoon,
      }).open();

    const addTool = (text, action) => {
      const button = tools.createEl("button", { cls: "vs-tool", text });
      button.addEventListener("click", action);
      return button;
    };

    addTool("Duplicate", () => {
      const index = current;
      const hint = hintLine();
      askName("Name of the new version", versions[index].label + " (copy)", (label) => {
        const result = collect();
        if (!result) return;
        result.list.splice(index + 1, 0, { label, text: result.list[index].text });
        save(result.list, index + 1, hint, result.typed);
      });
    });

    const remove = addTool("Delete", () => {
      const index = current;
      const hint = hintLine();
      new ConfirmModal(this.app, "Delete version \"" + versions[index].label + "\"?", () => {
        const list = versions.slice();
        list.splice(index, 1);
        save(list, Math.min(index, list.length - 1), hint, null);
      }, settleSoon).open();
    });

    let points = [];
    let dragged = null;
    let clicked = null; // точка, по которой был первый щелчок двойного

    // Прокручивает полосу точек так, чтобы активная оказалась посередине
    const center = (smooth) => {
      const point = points[current];
      if (!point || !point.isConnected) return;
      const left = point.offsetLeft - (track.clientWidth - point.offsetWidth) / 2;
      track.scrollTo({ left, behavior: smooth ? "smooth" : "auto" });
    };

    const editName = (index) => {
      if (renaming) return;
      const original = versions[index].label;
      const point = points[index];
      // Поле нельзя вложить в кнопку, поэтому на время правки точка становится div
      const holder = createDiv({ cls: point.className + " vs-renaming" });
      holder.createSpan({ cls: "vs-dot" });
      const input = holder.createEl("input", { cls: "vs-name", type: "text" });
      input.value = original;
      point.replaceWith(holder);
      root.addClass("is-renaming");
      isolate(input, false);

      const scope = new Scope();
      const release = () => this.app.keymap.popScope(scope);
      const close = () => {
        renaming = null;
        release();
        root.removeClass("is-renaming");
      };
      const finish = (cancel, target = current) => {
        if (renaming?.input !== input) return;
        const label = input.value.trim();
        close();
        holder.replaceWith(point);
        if (cancel || !label || label === original) {
          go(target);
          return settleSoon();
        }
        const result = collect();
        if (!result) return;
        result.list[index] = { label, text: result.list[index].text };
        save(result.list, target, hintLine(), result.typed);
      };
      renaming = { input, index, finish, close };

      input.addEventListener("focus", () => {
        release();
        this.app.keymap.pushScope(scope);
      });
      input.addEventListener("blur", () => {
        // Переключение в другое окно не завершает правку
        if (input.ownerDocument.activeElement !== input) finish(false);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          finish(e.key === "Escape");
        }
      });

      input.focus({ preventScroll: true });
      input.select();
    };

    // Пока открыто поле названия, нажатие на точки не должно уводить из него фокус раньше щелчка
    nav.addEventListener("mousedown", (e) => {
      if (renaming && e.target.tagName !== "INPUT") e.preventDefault();
    });

    // Щелчок по полю вокруг текста ставит курсор в редактор
    content.addEventListener("mousedown", (e) => {
      if (!editor || e.target !== content) return;
      e.preventDefault();
      editor.focus();
    });

    const mount = () => {
      const box = content.createDiv({ cls: "vs-native" });
      const text = versions[current].text;
      try {
        editor = this.createNativeEditor(box, ctx.sourcePath, text, settleSoon);
      } catch (error) {
        console.error("Character Tracker: родной редактор не открылся", error);
        box.empty();
        if (!this.editorFailed) new Notice("The Obsidian editor failed to open, using a plain text field.");
        this.editorFailed = true;
        editor = createTextarea(this.app, box, text);
      }
      isolate(box, editor.native);
    };

    const show = (i, smooth = true) => {
      current = Math.max(0, Math.min(i, versions.length - 1));
      this.opened.set(keyOf(source), current);
      refused = null;

      // Пока меняется содержимое, блок не должен схлопываться
      const height = content.offsetHeight || this.heights.get(keyOf(source));
      if (height) content.style.minHeight = height + "px";

      unmount();
      if (child) owner.removeChild(child);
      child = null;
      content.empty();
      if (live) {
        mount();
      } else {
        child = owner.addChild(new MarkdownRenderChild(content));
        const page = content.createDiv();
        MarkdownRenderer.render(this.app, versions[current].text, page, ctx.sourcePath, child);
      }

      // Два кадра: редактор успевает измерить строки
      const win = root.ownerDocument.defaultView;
      win.requestAnimationFrame(() => win.requestAnimationFrame(() => (content.style.minHeight = "")));

      points.forEach((p, n) => {
        p.classList.toggle("is-active", n === current);
        p.classList.toggle("is-passed", n < current);
      });
      prev.disabled = current === 0;
      next.disabled = current === versions.length - 1;
      remove.disabled = versions.length === 1;
      center(smooth);
    };

    const draw = () => {
      renaming?.close();
      track.empty();
      points = versions.map((v, i) => {
        const point = track.createEl("button", { cls: "vs-point", attr: { draggable: "true" } });
        point.createSpan({ cls: "vs-dot" });
        point.createSpan({ cls: "vs-label", text: v.label });
        point.title = v.label;
        point.addEventListener("click", (e) => {
          if (e.detail > 1) return;
          clicked = i;
          go(i);
        });

        // Перетаскивание точки вместе с содержимым
        point.addEventListener("dragstart", (e) => {
          e.stopPropagation();
          dragged = i;
          e.dataTransfer.setData("text/plain", v.label);
          e.dataTransfer.effectAllowed = "move";
        });
        point.addEventListener("dragover", (e) => {
          if (dragged === null) return;
          e.preventDefault();
          e.stopPropagation();
          point.classList.add("is-target");
        });
        point.addEventListener("dragleave", () => point.classList.remove("is-target"));
        point.addEventListener("drop", (e) => {
          e.preventDefault();
          e.stopPropagation();
          point.classList.remove("is-target");
          if (dragged !== null) move(dragged, i);
          dragged = null;
        });
        point.addEventListener("dragend", () => (dragged = null));
        return point;
      });
      show(current, false);
    };

    // Узнать режим можно, только когда блок уже вставлен на страницу
    const decide = () => {
      if (live || !alive || !root.isConnected) return;
      const host = root.closest(".markdown-source-view, .markdown-preview-view");
      if (!host?.classList.contains("is-live-preview")) return;
      live = true;
      // Сюда же приходит фокус, вернувшийся из меню или окна куда-то вне блока
      owner.registerDomEvent(root.ownerDocument, "focusin", settleSoon);
      show(current, false);
    };

    // Срабатывает и при первом появлении блока на экране, и при изменении ширины
    const resize = new ResizeObserver(() => {
      decide();
      center(false);
    });
    resize.observe(track);

    // Блок перерисовывается или заметку закрывают: набранное надо успеть забрать
    owner.register(() => {
      alive = false;
      resize.disconnect();
      const typed = typedText();
      const newName = renaming?.input.value.trim();
      const renamed = renaming?.index;
      renaming?.close();
      unmount();

      const list = versions.slice();
      let changed = false;
      if (typed !== null) {
        const text = clean(typed);
        if (splits(text)) {
          navigator.clipboard.writeText(typed);
          new Notice("A line starting with === would split the version. Not saved; your text is in the clipboard.");
        } else {
          list[current] = { label: list[current].label, text };
          changed = true;
        }
      }
      if (newName && newName !== list[renamed].label) {
        list[renamed] = { label: newName, text: list[renamed].text };
        changed = true;
      }
      // Писать в заметку прямо во время её перерисовки нельзя, поэтому чуть позже
      const hint = hintLine();
      const index = current;
      if (changed) window.setTimeout(() => save(list, index, hint, typed, false));
    });

    // Двойной щелчок ловится на всей полосе: после первого щелчка точка уезжает в середину
    track.addEventListener("dblclick", (e) => {
      if (clicked !== null && e.target.closest(".vs-point")) editName(clicked);
    });

    prev.addEventListener("click", () => go(current - 1));
    next.addEventListener("click", () => go(current + 1));
    nav.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { e.preventDefault(); go(current - 1); }
      if (e.key === "ArrowRight") { e.preventDefault(); go(current + 1); }
    });

    draw();
    decide();
    queueMicrotask(decide);
  }
};
