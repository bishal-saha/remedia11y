// Kestrel demo shop behaviour: menu toggle, newsletter dialog, contact form errors, and the
// seeded keyboard problems (wishlist reacts to clicks only; the cart quantity traps Tab).
const toggle = document.querySelector(".menu-toggle");
const menu = document.getElementById("menu");
toggle?.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") === "true";
  toggle.setAttribute("aria-expanded", String(!open));
  menu.hidden = open;
});

const dialog = document.getElementById("newsletter");
document.getElementById("newsletter-open")?.addEventListener("click", () => {
  dialog.hidden = false;
  document.getElementById("newsletter-email").focus();
});
document.getElementById("newsletter-close")?.addEventListener("click", () => {
  dialog.hidden = true;
});

document.getElementById("contact-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const email = document.getElementById("email");
  document.getElementById("email-error").hidden = email.value.includes("@");
});

document.getElementById("wishlist")?.addEventListener("click", (event) => {
  event.currentTarget.textContent = "\u2665 Added to wishlist";
});

document.getElementById("qty")?.addEventListener("keydown", (event) => {
  if (event.key === "Tab") event.preventDefault();
});
