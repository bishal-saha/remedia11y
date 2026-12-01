// Kestrel demo shop behaviour: menu toggle, newsletter dialog, contact form errors.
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
