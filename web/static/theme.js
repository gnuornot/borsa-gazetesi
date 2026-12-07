// Açık/koyu tema. <head> içinde, CSS'ten önce yüklenir ki sayfa yanlış renkte yanıp sönmesin.
// Açılışta her zaman işletim sisteminin ayarına uyar (sistem koyu → panel koyu).
// ☀/☾ düğmesiyle yapılan seçim yalnız bu sekmede, sayfalar arasında gezinirken korunur (sessionStorage);
// panel yeniden açılınca ya da sistem ayarı değişince yine sistem ayarı geçerli olur.
(function () {
  var KEY = "tema", root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  function systemDark() { return !!(mq && mq.matches); }
  function choice() { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } }
  function setChoice(v) { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) {} }
  function apply(dark) {
    root.dataset.theme = dark ? "dark" : "light";
    var b = document.querySelector(".theme-toggle");
    if (b) {
      b.textContent = dark ? "☀" : "☾";
      b.setAttribute("aria-label", dark ? "Açık temaya geç" : "Koyu temaya geç");
      b.title = b.getAttribute("aria-label") + " (açılışta sistem ayarı kullanılır)";
    }
    document.dispatchEvent(new CustomEvent("temadegisti", { detail: { dark: dark } }));
  }
  var c = choice();
  root.dataset.theme = (c ? c === "koyu" : systemDark()) ? "dark" : "light";
  // Sistem ayarı değişirse ona uy ve sekmedeki elle seçimi unut.
  if (mq && mq.addEventListener) mq.addEventListener("change", function (e) { setChoice(null); apply(e.matches); });
  document.addEventListener("DOMContentLoaded", function () {
    var nav = document.querySelector(".site-nav");
    if (!nav) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "theme-toggle";
    b.addEventListener("click", function () {
      var dark = root.dataset.theme !== "dark";
      setChoice(dark === systemDark() ? null : (dark ? "koyu" : "acik"));
      apply(dark);
    });
    nav.appendChild(b);
    apply(root.dataset.theme === "dark");
  });
})();
