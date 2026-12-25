const { Plugin, MarkdownRenderer, MarkdownRenderChild, MarkdownView, Modal, Notice, Scope, TFile } = require("obsidian");
const { keymap } = require("@codemirror/view");
const { Prec } = require("@codemirror/state");

const LABEL_LINE = /^===\s+(.+?)\s*$/; // строка вида "=== Подпись" начинает новую версию

// Убирает пустые строки в начале и конце, отступы внутри текста не трогает
const trimBlank = (text) => text.replace(/^(\s*\n)+/, "").replace(/\s+$/, "");
const normalize = (text) => text.replace(/\r/g, "").replace(/\s+$/, "");

// Markdown сворачивает несколько пустых строк подряд в один отступ. Каждую лишнюю строку
// возвращаем пустым блоком; внутри кода, формул и комментариев ничего не трогаем
function keepBlankLines(text) {
  // Отрицательный отступ гасит интервал предыдущего абзаца, чтобы он не посчитался дважды
  const gap = (count) =>
    '<div style="height: calc(' + count + ' * var(--line-height-normal) * 1em); margin-top: calc(-1 * var(--p-spacing))"></div>';
  const out = [];
  let fence = null; // чем закроется открытый блок кода
  let math = false;
  let comment = false;
  let blank = 0;
  for (const line of text.split("\n")) {
    if (/^[ \t]*$/.test(line)) {
      if (!fence && !math && !comment) blank++;
      out.push(line);
      continue;
    }
    // Перед строкой с отступом не вставляем: это разорвало бы вложенный список или код
    if (blank > 1 && !/^[ \t]/.test(line)) out.push(gap(blank - 1), "");
    blank = 0;
    out.push(line);
    if (fence) {
      if (fence.test(line)) fence = null;
      continue;
    }
    if (!math && !comment) {
      const open = line.match(/^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}(?=[^`]*$)|~{3,})/);
      if (open) {
        fence = new RegExp("^\\s*" + open[1][0] + "{" + open[1].length + ",}\\s*$");
        continue;
      }
    }
    const plain = line.replace(/(`+).*?\1/g, ""); // $$ и %% внутри `кода` не считаются
    if (!comment && plain.split("$$").length % 2 === 0) math = !math;
    if (!math && plain.split("%%").length % 2 === 0) comment = !comment;
  }
  return out.join("\n");
}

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

// Ставит редактор в box. onDone вызывается по Esc и Ctrl+Enter
function createEditor(app, EditorClass, box, file, value, onDone) {
  const { workspace } = app;
  // Так редактор «представляется» Obsidian, чтобы команды и горячие клавиши шли в него
  const info = {
    app, file, editor: null, editMode: null, hoverPopover: null,
    getMode: () => "source",
    onMarkdownScroll() {}, syncScroll() {}, showSearch() {},
  };
  const done = () => { window.setTimeout(onDone); return true; };
  let menuClosed = false; // Esc, закрывший меню, не должен заодно закончить правку

  class VersionEditor extends EditorClass {
    buildLocalExtensions() {
      const keys = [{ key: "Mod-Enter", run: done }];
      // В режиме Vim клавиша Esc нужна самому редактору
      if (!app.vault.getConfig?.("vimMode")) keys.push({ key: "Escape", run: () => menuClosed || done() });
      return [...super.buildLocalExtensions(), Prec.highest(keymap.of(keys))];
    }
  }

  const view = new VersionEditor(app, box, info);
  info.editMode = view;
  info.editor = view.editor;
  view.load();
  view.set(value);

  const scope = new Scope(app.scope);
  scope.register(["Mod"], "Enter", () => true); // не открывать ссылку, а отдать клавиши редактору
  box.addEventListener("focusin", () => {
    app.keymap.popScope(scope);
    app.keymap.pushScope(scope);
    workspace.activeEditor = info;
  });
  box.addEventListener("focusout", () => app.keymap.popScope(scope));

  const menuRef = workspace.on("editor-menu", (menu, editor) => {
    if (editor !== view.editor) return;
    menu.onHide(() => {
      menuClosed = true;
      window.setTimeout(() => (menuClosed = false));
    });
  });

  // Не даём Obsidian вернуть фокус самой заметке, пока идёт правка внутри неё
  const hadOwn = Object.prototype.hasOwnProperty.call(workspace, "setActiveLeaf");
  const setActiveLeaf = workspace.setActiveLeaf;
  const guarded = function (leaf, ...rest) {
    if (box.contains(box.ownerDocument.activeElement) && leaf?.view?.containerEl?.contains(box)) return;
    return setActiveLeaf.call(this, leaf, ...rest);
  };
  workspace.setActiveLeaf = guarded;

  return {
    value: () => view.editor.getValue(),
    focus() {
      view.editor.focus();
      view.editor.setCursor(view.editor.offsetToPos(view.editor.getValue().length));
    },
    destroy() {
      app.keymap.popScope(scope);
      workspace.offref(menuRef);
      if (workspace.setActiveLeaf === guarded) {
        if (hadOwn) workspace.setActiveLeaf = setActiveLeaf;
        else delete workspace.setActiveLeaf;
      }
      // Только сброс: присвоить обратно обычную заметку Obsidian не даёт (молча игнорирует).
      // После null он сам берёт открытую заметку
      if (workspace.activeEditor === info) workspace.activeEditor = null;
      view.unload();
      view.destroy();
    },
  };
}

class TextModal extends Modal {
  constructor(app, { title, value, onSave }) {
    super(app);
    Object.assign(this, { heading: title, value, onSave });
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
  }
}

class ConfirmModal extends Modal {
  constructor(app, text, onYes) {
    super(app);
    Object.assign(this, { text, onYes });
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
}

module.exports = class CharacterTrackerPlugin extends Plugin {
  onload() {
    // Какая версия открыта в каждом блоке (помнится, пока Obsidian запущен)
    this.opened = new Map();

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

  createNativeEditor(box, path, value, onDone) {
    const found = this.app.vault.getAbstractFileByPath(path);
    const file = found instanceof TFile && found.extension === "md" ? found : this.app.vault.getMarkdownFiles()[0];
    this.editorClass ??= findEditorClass(this.app, file);
    return createEditor(this.app, this.editorClass, box, file, value, onDone);
  }

  // Заменяет содержимое блока в заметке. Возвращает false, если блок не найден.
  async writeBlock(path, oldSource, newSource, hint) {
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

    const prev = nav.createEl("button", { cls: "vs-arrow", text: "‹", attr: { "aria-label": "Previous version" } });
    const track = nav.createDiv({ cls: "vs-track" });
    const next = nav.createEl("button", { cls: "vs-arrow", text: "›", attr: { "aria-label": "Next version" } });

    const hintLine = () => {
      const info = ctx.getSectionInfo(el);
      return info ? info.lineStart : 0;
    };

    // Записывает новый список версий в заметку и перерисовывает блок
    const save = async (newVersions, index, hint, unsavedText) => {
      const newSource = normalize(serialize(preamble, newVersions));
      this.opened.set(keyOf(newSource), index);
      if (await this.writeBlock(ctx.sourcePath, source, newSource, hint)) {
        source = newSource;
        versions = newVersions;
        current = index;
        draw();
        return;
      }
      if (unsavedText !== undefined) await navigator.clipboard.writeText(unsavedText);
      new Notice(
        "Could not save: the block has changed, or it is inside a list or quote." +
          (unsavedText !== undefined ? " Your text was copied to the clipboard." : "")
      );
    };

    const move = (from, to) => {
      if (to < 0 || to >= versions.length || from === to) return;
      const list = versions.slice();
      list.splice(to, 0, ...list.splice(from, 1));
      save(list, to, hintLine());
    };

    const askName = (title, value, onName) =>
      new TextModal(this.app, {
        title,
        value,
        onSave: (text) => {
          const name = text.trim();
          if (name) onName(name);
        },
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
        const list = versions.slice();
        list.splice(index + 1, 0, { label, text: versions[index].text });
        save(list, index + 1, hint);
      });
    });

    const remove = addTool("Delete", () => {
      const index = current;
      const hint = hintLine();
      new ConfirmModal(this.app, "Delete version \"" + versions[index].label + "\"?", () => {
        const list = versions.slice();
        list.splice(index, 1);
        save(list, Math.min(index, list.length - 1), hint);
      }).open();
    });

    const done = tools.createEl("button", { cls: "vs-tool vs-edit-only mod-cta", text: "Done" });
    done.addEventListener("click", () => session && session.finish());
    const cancel = tools.createEl("button", { cls: "vs-tool vs-edit-only", text: "Cancel" });
    cancel.addEventListener("click", () => session && session.finish(undefined, true));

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
    // Срабатывает и при первом появлении блока на экране, и при изменении ширины
    const resize = new ResizeObserver(() => center(false));
    resize.observe(track);
    owner.register(() => resize.disconnect());

    // Открытое сейчас поле (текст или название); finish(куда перейти, отменить ли)
    let session = null;

    const startSession = (field, finish, native = false) => {
      let release = () => {};
      root.addClass("is-editing");
      // Чтобы Obsidian не перехватывал щелчки и клавиши внутри поля
      const isolated = ["dblclick", "keydown", "paste", "cut", "copy", "drop"];
      // Щелчки из родного редактора должны доходить до окна: по ним Obsidian закрывает свои меню
      if (!native) isolated.push("mousedown", "click", "contextmenu");
      for (const type of isolated) {
        field.addEventListener(type, (e) => e.stopPropagation());
      }

      if (native) {
        // Фокус может уйти в меню, окно или подсказку: тогда правка не заканчивается
        field.addEventListener("focusout", () =>
          window.setTimeout(() => {
            const doc = field.ownerDocument;
            if (session?.field !== field || field.contains(doc.activeElement)) return;
            if (doc.querySelector(".menu, .modal-container, .suggestion-container, .prompt")) return;
            session.finish();
          })
        );
      } else {
        // Область клавиш без родителя: горячие клавиши Obsidian не меняют заметку вне блока
        const scope = new Scope();
        release = () => this.app.keymap.popScope(scope);
        field.addEventListener("focus", () => {
          release();
          this.app.keymap.pushScope(scope);
        });
        field.addEventListener("blur", () => {
          release();
          // Переключение в другое окно не завершает правку
          if (field.ownerDocument.activeElement !== field && session?.field === field) session.finish();
        });
      }
      session = { field, finish, release: () => release() };
    };

    const endSession = () => {
      const ended = session;
      session = null;
      ended.release();
      root.removeClass("is-editing");
    };

    // Переход на версию; открытое поле перед этим сохраняется
    const go = (i) => {
      const target = Math.max(0, Math.min(i, versions.length - 1));
      if (session) session.finish(target);
      else show(target);
    };

    const editText = () => {
      if (session) return;
      const index = current;
      const hint = hintLine();
      const original = versions[index].text;
      if (child) owner.removeChild(child);
      child = null;
      content.empty();

      // Общее завершение правки для родного редактора и запасного поля
      const commit = (text, target, cancel) => {
        const clean = trimBlank(text.replace(/\r/g, ""));
        if (cancel || clean === original) return show(target);
        if (clean.split("\n").some((line) => LABEL_LINE.test(line))) {
          navigator.clipboard.writeText(text);
          new Notice("A line starting with === would split the version. Not saved; your text is in the clipboard.");
          return show(target);
        }
        const list = versions.slice();
        list[index] = { label: list[index].label, text: clean };
        show(target);
        save(list, target, hint, text);
      };

      const box = content.createDiv({ cls: "vs-native" });
      let editor = null;
      try {
        editor = this.createNativeEditor(box, ctx.sourcePath, original, () => session?.field === box && session.finish());
      } catch (error) {
        console.error("Character Tracker: родной редактор не открылся", error);
        box.remove();
        new Notice("The Obsidian editor failed to open, using a plain text field.");
      }
      if (editor) {
        startSession(box, (target = index, cancel = false) => {
          const text = editor.value();
          endSession();
          editor.destroy();
          commit(text, target, cancel);
        }, true);
        editor.focus();
        return;
      }

      const area = content.createEl("textarea", { cls: "vs-editor" });
      area.value = original;
      const fit = () => {
        area.style.height = "auto";
        area.style.height = area.scrollHeight + 2 + "px";
      };
      area.addEventListener("input", fit);
      area.addEventListener("keydown", (e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          session.finish();
        }
      });

      startSession(area, (target = index, cancel = false) => {
        endSession();
        commit(area.value, target, cancel);
      });

      fit();
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    };

    const editName = (index) => {
      if (session) return;
      const hint = hintLine();
      const original = versions[index].label;
      const point = points[index];
      // Поле нельзя вложить в кнопку, поэтому на время правки точка становится div
      const holder = createDiv({ cls: point.className + " vs-renaming" });
      holder.createSpan({ cls: "vs-dot" });
      const input = holder.createEl("input", { cls: "vs-name", type: "text" });
      input.value = original;
      point.replaceWith(holder);

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          session.finish(undefined, e.key === "Escape");
        }
      });

      startSession(input, (target = current, cancel = false) => {
        endSession();
        holder.replaceWith(point);
        const label = input.value.trim();
        show(target);
        if (cancel || !label || label === original) return;
        const list = versions.slice();
        list[index] = { label, text: list[index].text };
        save(list, target, hint);
      });

      input.focus({ preventScroll: true });
      input.select();
    };

    // Пока открыто поле, нажатие на точки и кнопки не должно уводить из него фокус раньше щелчка
    for (const bar of [nav, tools]) {
      bar.addEventListener("mousedown", (e) => {
        if (session && e.target.tagName !== "INPUT") e.preventDefault();
      });
    }

    content.addEventListener("click", (e) => {
      // Ссылки, чекбоксы и прочие живые элементы работают как обычно; выделение текста тоже
      if (e.target.closest(".vs-root") !== root) return;
      if (e.target.closest("a, input, textarea, button, summary, label, img, audio, video, .internal-embed, .callout-title")) return;
      if (window.getSelection().toString()) return;
      editText();
    });

    // Если блок перерисовывается или заметку закрывают, набранное сохраняется
    owner.register(() => session && session.finish());

    const show = (i, smooth = true) => {
      current = Math.max(0, Math.min(i, versions.length - 1));
      this.opened.set(keyOf(source), current);

      if (child) owner.removeChild(child);
      child = owner.addChild(new MarkdownRenderChild(content));
      content.empty();
      const page = content.createDiv();
      MarkdownRenderer.render(this.app, keepBlankLines(versions[current].text), page, ctx.sourcePath, child);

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

    // Двойной щелчок ловится на всей полосе: после первого щелчка точка уезжает в середину
    track.addEventListener("dblclick", (e) => {
      if (clicked !== null && e.target.closest(".vs-point")) editName(clicked);
    });

    prev.addEventListener("click", () => go(current - 1));
    next.addEventListener("click", () => go(current + 1));
    nav.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") { e.preventDefault(); show(current - 1); }
      if (e.key === "ArrowRight") { e.preventDefault(); show(current + 1); }
    });

    draw();
  }
};
