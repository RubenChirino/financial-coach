/*
 * What the atlas does in the browser. Every page reads fine without it; this
 * adds the theme switch, search, enlarged diagrams and the clickable boards.
 * A classic script, so it also runs when the page is opened from disk.
 */
(() => {
  const root = document.documentElement;
  const es = root.lang === "es";
  const saved = () => {
    try {
      return JSON.parse(localStorage.getItem("fc-atlas") || "{}");
    } catch {
      return {};
    }
  };
  const save = (change) => {
    try {
      localStorage.setItem("fc-atlas", JSON.stringify({ ...saved(), ...change }));
    } catch {
      // Private windows may refuse storage; the choice then lasts for this page.
    }
  };
  const all = (selector, from = document) => [...from.querySelectorAll(selector)];

  // ---------- Theme and language ----------
  for (const button of all("[data-theme]")) {
    button.addEventListener("click", () => {
      const theme = root.classList.contains("light") ? "dark" : "light";
      root.classList.remove("light", "dark");
      root.classList.add(theme);
      save({ theme });
    });
  }
  for (const link of all("[data-lang]")) {
    link.addEventListener("click", () => {
      save({ lang: link.dataset.lang });
      // Same section, other language.
      link.hash = location.hash;
    });
  }

  // ---------- Where the reader is ----------
  const side = document.querySelector(".atlas-side");
  const here = side?.querySelector(".atlas-chapter[aria-current]");
  if (here && here.offsetTop > side.clientHeight * 0.5) {
    side.scrollTop = here.offsetTop - side.clientHeight * 0.25;
  }
  const toc = all("[data-toc]");
  if (toc.length > 0 && "IntersectionObserver" in window) {
    const mark = (id) => {
      for (const a of toc) {
        if (a.dataset.toc === id) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
      }
    };
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) mark(e.target.id);
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    for (const s of all("main section[id]")) seen.observe(s);
  }
  for (const a of all("#chapters a")) {
    a.addEventListener("click", () => document.getElementById("chapters")?.hidePopover?.());
  }

  // ---------- Dialogs ----------
  const dialog = (className) => {
    const d = document.createElement("dialog");
    d.className = `atlas-dialog ${className}`;
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    document.body.append(d);
    return d;
  };

  let zoom;
  for (const button of all("[data-expand]")) {
    button.addEventListener("click", () => {
      const figure = button.closest("[data-diagram]");
      const svg = figure?.querySelector("svg.atlas-svg");
      if (!svg) return;
      zoom ??= dialog("atlas-zoom");
      const bar = document.createElement("div");
      bar.className = "atlas-zoom-bar";
      bar.append(svg.querySelector("title")?.textContent ?? "");
      const close = document.createElement("button");
      close.type = "button";
      close.className = "atlas-icon-button";
      close.setAttribute("aria-label", es ? "Cerrar" : "Close");
      close.textContent = "✕";
      close.addEventListener("click", () => zoom.close());
      bar.append(close);
      const copy = svg.cloneNode(true);
      copy.style.minWidth = "";
      // The original keeps its ids; two elements can't share one.
      for (const el of [copy, ...all("[id]", copy)]) el.removeAttribute("id");
      copy.removeAttribute("aria-labelledby");
      copy.removeAttribute("aria-describedby");
      zoom.replaceChildren(bar, copy);
      zoom.showModal();
    });
  }

  // ---------- Boards: a box opens its card ----------
  for (const board of all("[data-panels]")) {
    const panels = all("[data-panel]", board);
    const links = all("[data-board]", board);
    const show = (id) => {
      for (const p of panels) p.hidden = p.id !== id;
      for (const l of links) {
        if (l.dataset.board === id) l.setAttribute("aria-current", "true");
        else l.removeAttribute("aria-current");
      }
    };
    for (const link of links) {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        show(link.dataset.board);
        const panel = document.getElementById(link.dataset.board);
        panel?.scrollIntoView({ block: "nearest" });
      });
    }
    show(board.dataset.panels);
  }

  // ---------- Motion samples ----------
  for (const button of all("[data-replay]")) {
    button.addEventListener("click", () => {
      for (const el of all("[data-motion-sample]", button.closest("[data-motion-set]"))) {
        el.style.animation = "none";
        el.getBoundingClientRect();
        el.style.animation = "";
      }
    });
  }

  // ---------- Privacy sample ----------
  for (const button of all("[data-privacy-toggle]")) {
    button.addEventListener("click", () => {
      const on = root.dataset.privacy !== "on";
      if (on) root.dataset.privacy = "on";
      else delete root.dataset.privacy;
      button.setAttribute("aria-pressed", String(on));
    });
  }

  // ---------- Search ----------
  const fold = (s) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  const entries = (window.ATLAS_SEARCH || []).map((e) => ({
    ...e,
    title_: fold(e.title),
    all_: fold(`${e.title} ${e.chapter} ${e.text}`),
  }));
  let search;
  const find = (query) => {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return entries;
    return entries
      .filter((e) => terms.every((t) => e.all_.includes(t)))
      .sort(
        (a, b) =>
          terms.filter((t) => b.title_.includes(t)).length -
          terms.filter((t) => a.title_.includes(t)).length,
      );
  };
  const openSearch = () => {
    if (!search) {
      search = dialog("atlas-search");
      const label = es ? "Buscar en el atlas" : "Search the atlas";
      search.setAttribute("aria-label", label);
      const input = document.createElement("input");
      input.type = "search";
      input.placeholder = label;
      input.setAttribute("aria-label", label);
      const list = document.createElement("ul");
      let at = 0;
      const select = (i) => {
        const links = all("a", list);
        at = Math.max(0, Math.min(i, links.length - 1));
        for (const [k, a] of links.entries()) a.setAttribute("aria-selected", String(k === at));
        links[at]?.scrollIntoView({ block: "nearest" });
      };
      const draw = () => {
        const found = find(input.value).slice(0, 40);
        const items = found.map((e) => {
          const a = document.createElement("a");
          a.href = e.href;
          const where = document.createElement("small");
          where.textContent = e.chapter;
          a.append(e.title, where);
          a.addEventListener("click", () => search.close());
          const li = document.createElement("li");
          li.append(a);
          return li;
        });
        if (items.length === 0) {
          const none = document.createElement("p");
          none.textContent = es ? "Nada con esas palabras." : "Nothing with those words.";
          items.push(none);
        }
        list.replaceChildren(...items);
        select(0);
      };
      input.addEventListener("input", draw);
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") select(at + 1);
        else if (e.key === "ArrowUp") select(at - 1);
        else if (e.key === "Enter") all("a", list)[at]?.click();
        else return;
        e.preventDefault();
      });
      search.append(input, list);
      search.redraw = draw;
    }
    search.querySelector("input").value = "";
    search.redraw();
    search.showModal();
  };
  for (const button of all("[data-search]")) button.addEventListener("click", openSearch);
  document.addEventListener("keydown", (e) => {
    const typing = /^(input|textarea|select)$/i.test(e.target.tagName ?? "");
    const command = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
    if (command || (e.key === "/" && !typing)) {
      e.preventDefault();
      openSearch();
    }
  });
})();
