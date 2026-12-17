/* Gemeinsames Verhalten aller Seiten: Menü, Reveals, Leitung, Leitsatz. */
(() => {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const initNav = () => {
    const toggle = document.querySelector(".nav-toggle");
    const nav = document.getElementById("site-nav");
    if (!toggle || !nav) return;

    const setOpen = (open) => {
      nav.classList.toggle("is-open", open);
      document.body.classList.toggle("nav-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Menü schließen" : "Menü öffnen");
    };

    toggle.addEventListener("click", () => setOpen(!nav.classList.contains("is-open")));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && nav.classList.contains("is-open")) {
        setOpen(false);
        toggle.focus();
      }
    });
  };

  /* Runter scrollen blendet die Navigation aus, hoch scrollen holt sie zurück. */
  const initHeader = () => {
    const header = document.querySelector(".site-header");
    if (!header) return;

    let lastY = window.scrollY;
    let queued = false;

    const update = () => {
      queued = false;
      const y = window.scrollY;
      const menuOpen = document.body.classList.contains("nav-open");
      if (menuOpen || y < 80 || y < lastY - 4) {
        header.classList.remove("is-hidden");
      } else if (y > lastY + 4) {
        header.classList.add("is-hidden");
      }
      if (Math.abs(y - lastY) > 4) lastY = y;
    };

    window.addEventListener(
      "scroll",
      () => {
        if (queued) return;
        queued = true;
        window.requestAnimationFrame(update);
      },
      { passive: true },
    );

    /* Wer per Tastatur in die Navigation springt, muss sie sehen. */
    header.addEventListener("focusin", () => header.classList.remove("is-hidden"));
  };

  /* Jeder Abschnitt steigt einmal auf, wenn er ins Bild kommt. */
  const initReveals = () => {
    const items = document.querySelectorAll("[data-reveal]");
    if (!("IntersectionObserver" in window)) {
      items.forEach((item) => item.classList.add("is-in"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in");
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    items.forEach((item) => observer.observe(item));
  };

  /* Leitung und Leitsatz hängen beide an der Scrollposition; ein rAF pro Frame. */
  const initScroll = () => {
    const track = document.querySelector(".track");
    const words = Array.from(document.querySelectorAll("[data-words]")).map(splitWords);
    if (!track && !words.length) return;

    let queued = false;

    const paint = () => {
      queued = false;
      const viewport = window.innerHeight;

      /* Gefüllt ist, was über der Bildschirmmitte liegt. Am Seitenende erreicht das
         Ende der Leitung die Mitte oft nicht mehr; deshalb wird so gestreckt, dass
         die Linie genau beim letzten Scrollpixel voll ist. */
      if (track) {
        const { top, height } = track.getBoundingClientRect();
        const maxScroll = document.documentElement.scrollHeight - viewport;
        const topAtEnd = top + window.scrollY - maxScroll;
        const reachAtEnd = (viewport / 2 - topAtEnd) / height;
        const raw = (viewport / 2 - top) / height;
        const progress = Math.min(Math.max(raw / Math.min(Math.max(reachAtEnd, 0.01), 1), 0), 1);
        track.style.setProperty("--progress", progress.toFixed(4));
      }

      /* Ein Wort wird hell, sobald es die Linie bei 70 % der Fensterhöhe passiert. */
      words.flat().forEach((word) => {
        word.classList.toggle("is-on", reduceMotion.matches || word.getBoundingClientRect().top < viewport * 0.7);
      });
    };

    const requestPaint = () => {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(paint);
    };

    window.addEventListener("scroll", requestPaint, { passive: true });
    window.addEventListener("resize", requestPaint);
    paint();
  };

  /* Zerlegt den Text in einzelne Wörter. Vorleser bekommen den ganzen Satz. */
  function splitWords(element) {
    const text = element.textContent.trim().replace(/\s+/g, " ");
    element.setAttribute("aria-label", text);
    element.textContent = "";

    return text.split(" ").map((part, index) => {
      if (index) element.append(" ");
      const word = document.createElement("span");
      word.className = "word";
      word.setAttribute("aria-hidden", "true");
      word.textContent = part;
      element.append(word);
      return word;
    });
  }

  /* Kopie der Antennenstriche in Hintergrundfarbe als Hintergrundbild der
     Überschrift. Mit background-clip: text erscheint sie nur innerhalb der Buchstaben. */
  const initHeroStrokes = () => {
    const heading = document.querySelector(".hero h1");
    const svg = document.querySelector(".hero__antenna svg");
    if (!heading || !svg) return;

    const pageColor = getComputedStyle(document.documentElement).getPropertyValue("--page").trim();
    let queued = false;

    const paint = () => {
      queued = false;
      const svgBox = svg.getBoundingClientRect();
      if (svgBox.width === 0) {
        heading.classList.remove("is-overlaid");
        return;
      }

      const clone = svg.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", svgBox.width);
      clone.setAttribute("height", svgBox.height);
      clone.setAttribute("color", pageColor);
      const image = new XMLSerializer().serializeToString(clone);

      const headingBox = heading.getBoundingClientRect();
      heading.style.setProperty("--antenna-strokes", `url("data:image/svg+xml,${encodeURIComponent(image)}")`);
      heading.style.setProperty("--antenna-x", `${svgBox.left - headingBox.left}px`);
      heading.style.setProperty("--antenna-y", `${svgBox.top - headingBox.top}px`);
      heading.style.setProperty("--antenna-w", `${svgBox.width}px`);
      heading.style.setProperty("--antenna-h", `${svgBox.height}px`);
      heading.classList.add("is-overlaid");
    };

    const requestPaint = () => {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(paint);
    };

    window.addEventListener("resize", requestPaint);
    if (document.fonts) document.fonts.ready.then(requestPaint);
    paint();
  };

  /* Projektkarten auf der Startseite als Karussell (Splide, assets/vendor). */
  const initProjectCarousel = () => {
    const root = document.querySelector(".projects.splide");
    if (!root || !window.Splide) return;

    const splide = new window.Splide(root, {
      type: "loop",
      focus: "center",
      perPage: 1,
      padding: "18%",
      gap: "var(--space-100)",
      speed: reduceMotion.matches ? 0 : 500,
      breakpoints: {
        1000: { padding: "10%" },
        599: { padding: "8%" },
      },
      i18n: {
        prev: "Vorheriges Projekt",
        next: "Nächstes Projekt",
        first: "Zum ersten Projekt",
        last: "Zum letzten Projekt",
        slideX: "Zu Projekt %s",
        pageX: "Zu Seite %s",
        carousel: "Karussell",
        select: "Projekt auswählen",
        slide: "Projekt",
        slideLabel: "%s von %s",
      },
    });

    /* Splide setzt is-active erst nach der Bewegung. Die Hervorhebung soll
       sofort beim Start wechseln, daher eine eigene Klasse auf „move“. */
    const focus = (index) => {
      splide.Components.Slides.get(true).forEach((slide) => {
        slide.slide.classList.toggle("is-focus", slide.index === index);
      });
    };
    splide.on("mounted", () => focus(splide.index));
    splide.on("move", (newIndex) => focus(newIndex));
    splide.mount();
  };

  initNav();
  initHeader();
  initReveals();
  initScroll();
  initHeroStrokes();
  initProjectCarousel();
})();
