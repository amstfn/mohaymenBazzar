"use strict";

const byId = id => document.getElementById(id);
const form = document.querySelector("form");
const title = document.querySelector("h1");
let registering = false;
let sessionToken;

function selectMode(register) {
  registering = register;
  byId("error").textContent = "";
  byId("login").setAttribute("aria-pressed", String(!register));
  byId("register").setAttribute("aria-pressed", String(register));
  byId("extra").disabled = !register;
  for (const id of ["extra", "hint", "length"]) byId(id).hidden = !register;
  byId("password").value = "";
  byId("password").autocomplete = register ? "new-password" : "current-password";
  title.textContent = register ? "عضویت با دعوت‌نامه" : "خوش آمدید";
  byId("submit").textContent = register ? "ساخت حساب" : "ورود به حساب";
}

function showAccount(user) {
  form.reset();
  sessionToken = user?.csrf;
  byId("guest").hidden = Boolean(user);
  byId("account").hidden = !user;
  byId("role").textContent = "";
  if (user) {
    title.textContent = "سلام، " + user.displayName;
    byId("role").textContent = user.canSell ? "فروشنده" : "بیننده";
  } else {
    selectMode(false);
  }
  title.focus();
}

async function request(path, data, token) {
  const response = await fetch("/api/" + path, data ? {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify(data),
  } : {});
  if (response.status === 401 && ["me", "logout"].includes(path)) return null;
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "درخواست انجام نشد.");
  return result;
}

async function run(action) {
  byId("error").textContent = "";
  byId("status").textContent = "لطفاً صبر کنید…";
  const controls = document.querySelectorAll("button, input");
  controls.forEach(control => control.disabled = true);
  try {
    await action();
  } catch (error) {
    byId("error").textContent = error instanceof TypeError || error instanceof SyntaxError
      ? "ارتباط با سرور برقرار نشد. دوباره تلاش کنید." : error.message;
    byId("retry").hidden = !(byId("guest").hidden && byId("account").hidden);
  } finally {
    byId("status").textContent = "";
    controls.forEach(control => control.disabled = false);
  }
}

byId("login").onclick = () => selectMode(false);
byId("register").onclick = () => selectMode(true);
form.onsubmit = event => {
  event.preventDefault();
  return run(async () => {
    const data = { username: byId("username").value.trim(), password: byId("password").value };
    if (registering) {
      data.displayName = byId("displayName").value.trim();
      data.invite = byId("invite").value.trim();
    }
    const { csrf } = await request("csrf");
    await request(registering ? "register" : "login", data, csrf);
    const user = await request("me");
    if (!user) throw new Error("نشست ذخیره نشد. کوکی‌های مرورگر را بررسی کنید و از بخش ورود دوباره تلاش کنید.");
    showAccount(user);
  });
};
byId("logout").onclick = () => run(async () => {
  await request("logout", {}, sessionToken);
  showAccount(null);
});
run(async () => showAccount(await request("me")));
