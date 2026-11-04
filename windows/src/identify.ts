// identify.html: the number of the display being picked ("See my screen"),
// set by screen.rs before the page loads.
const n = (window as unknown as { __SCREEN_NUMBER?: number }).__SCREEN_NUMBER;
const el = document.getElementById("n");
if (el) el.textContent = n == null ? "" : String(n);
