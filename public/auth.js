"use strict";

const byId = id => document.getElementById(id);
const form = document.querySelector("form");
const title = document.querySelector("h1");
let registering = false;
let recovering = false;
let sessionToken;

function selectMode(register, reset = false) {
  registering = register;
  recovering = reset;
  byId("error").textContent = "";
  byId("notice").textContent = "";
  byId("login").setAttribute("aria-pressed", String(!register && !reset));
  byId("register").setAttribute("aria-pressed", String(register));
  byId("recover").setAttribute("aria-pressed", String(reset));
  byId("extra").disabled = !register;
  byId("reset-extra").disabled = !reset;
  byId("username").disabled = reset;
  byId("identity-fields").hidden = reset;
  byId("reset-extra").hidden = !reset;
  for (const id of ["extra", "hint"]) byId(id).hidden = !register;
  byId("length").hidden = !(register || reset);
  byId("password").value = "";
  byId("password").autocomplete = register || reset ? "new-password" : "current-password";
  title.textContent = reset ? "بازیابی رمز عبور" : register ? "عضویت با دعوت‌نامه" : "خوش آمدید";
  byId("submit").textContent = reset ? "ثبت رمز جدید" : register ? "ساخت حساب" : "ورود به حساب";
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
    byId("username").disabled = recovering;
  }
}

byId("login").onclick = () => selectMode(false);
byId("register").onclick = () => selectMode(true);
byId("recover").onclick = () => selectMode(false, true);
form.onsubmit = event => {
  event.preventDefault();
  return run(async () => {
    if (recovering) {
      const { csrf } = await request("csrf");
      await request("reset", {token:byId("reset-token").value.trim(), password:byId("password").value}, csrf);
      form.reset();
      selectMode(false);
      byId("notice").textContent = "رمز تغییر کرد. اکنون با رمز جدید وارد شوید.";
      return;
    }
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
