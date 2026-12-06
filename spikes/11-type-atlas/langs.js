// Test strings in several scripts, for spike 11 (a value word and a prompt each; not reviewed
// translations). Fonts from Google Fonts (Noto for scripts Fraunces doesn't cover).
export const LANGS = [
  { name: "English", font: "Fraunces", word: "belonging", line: "What matters to you when things get hard?" },
  { name: "Vietnamese", font: "Fraunces", word: "sự gắn bó", line: "Điều gì quan trọng với bạn khi mọi việc khó khăn?" },
  { name: "Arabic", font: "Noto Sans Arabic", word: "الانتماء", line: "ما الذي يهمك عندما تصعب الأمور؟", rtl: true },
  { name: "Hebrew", font: "Noto Sans Hebrew", word: "שייכות", line: "מה חשוב לך כשקשה?", rtl: true },
  { name: "Hindi", font: "Noto Sans Devanagari", word: "अपनापन", line: "जब चीज़ें मुश्किल हों, तब आपके लिए क्या मायने रखता है?" },
  { name: "Thai", font: "Noto Sans Thai", word: "ความเป็นส่วนหนึ่ง", line: "อะไรสำคัญกับคุณเมื่อเรื่องต่างๆ ยากลำบาก" },
  { name: "Japanese", font: "Noto Sans JP", word: "帰属意識", line: "物事が難しいとき、あなたにとって大切なことは何ですか？" },
  { name: "Chinese", font: "Noto Sans SC", word: "归属感", line: "当事情变得困难时，什么对你来说最重要？" },
  { name: "Korean", font: "Noto Sans KR", word: "소속감", line: "일이 어려워질 때 당신에게 중요한 것은 무엇인가요?" },
  { name: "Russian", font: "Noto Serif", word: "принадлежность", line: "Что для вас важно, когда трудно?" },
  { name: "Greek", font: "Noto Serif", word: "το ανήκειν", line: "Τι έχει σημασία για σένα όταν τα πράγματα δυσκολεύουν;" },
  { name: "Emoji", font: "Fraunces", word: "growth 🌱💛", line: "Color emoji print as one ink: a silhouette." },
];

export const FONTS_CSS =
  "https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700&family=Noto+Sans+Arabic:wght@400;700&family=Noto+Sans+Hebrew:wght@400;700&family=Noto+Sans+Devanagari:wght@400;700&family=Noto+Sans+Thai:wght@400;700&family=Noto+Sans+JP:wght@400;700&family=Noto+Sans+SC:wght@400;700&family=Noto+Sans+KR:wght@400;700&family=Noto+Serif:wght@400;700&family=Space+Grotesk:wght@400;700&family=Syne:wght@700&display=swap";

/**
 * Loads every font for the strings it has to draw (Google Fonts serves scripts in pieces), after
 * the stylesheet that declares them: asking before it arrives finds no fonts and resolves at once.
 */
export async function loadFonts() {
  let link = /** @type {HTMLLinkElement | null} */ (document.querySelector(`link[href="${FONTS_CSS}"]`));
  if (!link) {
    link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: FONTS_CSS });
    document.head.append(link);
  }
  if (![...document.styleSheets].some((sh) => sh.href === FONTS_CSS))
    await new Promise((resolve, reject) => {
      link.addEventListener("load", resolve, { once: true });
      link.addEventListener("error", reject, { once: true });
    });
  const jobs = [];
  for (const l of LANGS) {
    jobs.push(document.fonts.load(`700 40px "${l.font}"`, l.word));
    jobs.push(document.fonts.load(`400 14px "${l.font}"`, l.line));
  }
  const faces = (await Promise.all(jobs)).flat();
  if (!faces.length) throw new Error("no fonts loaded");
}
