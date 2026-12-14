"use strict";

const byId = id => document.getElementById(id);
const categories = {
  food: ["خوراکی", "🍒"],
  handmade: ["دست‌ساز", "☕"],
  personal: ["کالای شخصی", "🎧"],
};
const formatter = new Intl.NumberFormat("fa-IR");
const detail = byId("detail");
const editor = byId("editor");
const more = byId("more");
const grid = byId("listings");
let user;
let mine = false;
let category = "";
let listVersion = 0;
let detailVersion = 0;
let saving = false;

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

async function api(path, method = "GET", data) {
  const response = await fetch("/api/" + path, {
    method,
    headers: data ? { "Content-Type": "application/json", "X-CSRF-Token": user.csrf } : {},
    body: JSON.stringify(data),
  });
  if (response.status === 401) {
    location.replace("/");
    throw new Error("لطفاً دوباره وارد شوید.");
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "درخواست انجام نشد.");
  return result;
}

function message(error) {
  return error instanceof TypeError || error instanceof SyntaxError
    ? "پاسخ سرور دریافت نشد. اتصال و وضعیت آگهی را بررسی کنید." : error.message;
}

function summary(item) {
  const stock = item.stock ? formatter.format(item.stock) + " عدد موجود" : "ناموجود";
  return categories[item.category][0] + " · " + (item.archived ? "بایگانی‌شده" : stock);
}

function price(item) {
  return element("strong", formatter.format(item.price_toman) + " تومان", "price");
}

function card(item) {
  const article = element("article", "", "card");
  const art = element("div", "", "product-media is-fallback " + item.category);
  art.setAttribute("aria-hidden", "true");
  art.append(element("span", categories[item.category][1]));
  const content = element("div", "", "card-content");
  const heading = element("h3", "");
  const button = element("button", item.title, "card-trigger");
  button.onclick = () => showDetail(item.id);
  heading.append(button);
  content.append(element("p", summary(item), "listing-meta"), heading, price(item),
    element("p", item.seller, "listing-meta"));
  article.append(art, content);
  return article;
}

async function load(cursor = null) {
  const version = ++listVersion;
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (cursor != null) params.set("cursor", cursor);
  if (byId("search").value.trim()) params.set("q", byId("search").value.trim());
  if (cursor == null) grid.replaceChildren();
  more.hidden = true;
  byId("status").textContent = "در حال بارگذاری…";
  try {
    const result = await api((mine ? "me/listings?" : "listings?") + params);
    if (version !== listVersion) return;
    const cards = result.items.map(card);
    grid.append(...cards);
    if (cursor != null) cards[0]?.querySelector("button").focus();
    byId("status").textContent = grid.children.length ? "" : "آگهی‌ای پیدا نشد.";
    more.hidden = result.nextCursor == null;
    more.textContent = "نمایش بیشتر";
    more.onclick = () => load(result.nextCursor);
  } catch (error) {
    if (version !== listVersion) return;
    byId("status").textContent = message(error);
    more.textContent = "تلاش دوباره";
    more.onclick = () => load(cursor);
    more.hidden = false;
  }
}

function refresh() {
  byId("catalog-title").textContent = mine ? "آگهی‌های من" : "تازه‌ترین آگهی‌ها";
  byId("mode").setAttribute("aria-pressed", String(mine));
  byId("mode").textContent = mine ? "همهٔ آگهی‌ها" : "آگهی‌های من";
  for (const button of byId("filters").children) {
    button.setAttribute("aria-pressed", String(button.value === category));
  }
  return load();
}

async function showDetail(id) {
  const version = ++detailVersion;
  byId("detail-title").textContent = "در حال دریافت آگهی…";
  byId("content").replaceChildren();
  byId("owner").hidden = true;
  byId("detail-error").textContent = "";
  detail.showModal();
  try {
    const item = await api("listings/" + id);
    if (version !== detailVersion || !detail.open) return;
    byId("detail-title").textContent = item.title;
    const contact = element("p", "شناسهٔ فروشنده ");
    contact.append(element("bdi", item.contact_ref || "ثبت نشده"));
    byId("content").append(element("p", summary(item), "muted"), price(item),
      element("p", item.description, "description"), element("p", "فروشنده " + item.seller), contact);
    if (user.canSell && item.mine && !item.archived) {
      byId("owner").hidden = false;
      byId("edit").onclick = () => {
        detail.close();
        edit(item);
      };
      byId("archive").onclick = () => {
        if (confirm("آگهی بایگانی شود؟ بعد از بایگانی امکان ویرایش ندارید.")) {
          return save(detail, item.id, { archived: true });
        }
      };
    }
  } catch (error) {
    if (version !== detailVersion) return;
    byId("detail-title").textContent = "دریافت آگهی ناموفق بود";
    byId("detail-error").textContent = message(error);
  }
}

function integer(value) {
  const digits = value.trim().replace(/[۰-۹٠-٩]/g, digit => digit.charCodeAt(0) & 15);
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

function edit(item) {
  byId("editor-title").textContent = item ? "ویرایش آگهی" : "آگهی جدید";
  byId("save").textContent = item ? "ذخیرهٔ تغییرات" : "ثبت آگهی";
  byId("listing-error").textContent = "";
  byId("title").value = item?.title ?? "";
  byId("category").value = item?.category ?? "food";
  byId("description").value = item?.description ?? "";
  byId("price").value = item?.price_toman ?? "";
  byId("stock").value = item?.stock ?? "";
  byId("listing-form").onsubmit = event => {
    event.preventDefault();
    const data = {
      title: byId("title").value.trim(),
      category: byId("category").value,
      description: byId("description").value.trim(),
      price_toman: integer(byId("price").value),
      stock: integer(byId("stock").value),
    };
    if (!data.title || !data.description) {
      byId("listing-error").textContent = "عنوان و توضیحات را وارد کنید.";
    } else if (!(data.price_toman >= 1 && data.price_toman <= 1000000000 &&
                 data.stock >= 0 && data.stock <= 10000)) {
      byId("listing-error").textContent = "قیمت باید بین ۱ تا ۱٬۰۰۰٬۰۰۰٬۰۰۰ تومان و موجودی بین صفر تا ۱۰٬۰۰۰ باشد.";
    } else {
      return save(editor, item?.id, data);
    }
  };
  editor.showModal();
  byId("title").focus();
}

async function save(dialog, id, data) {
  if (saving) return;
  saving = true;
  const controls = dialog.querySelectorAll("button,input,textarea,select");
  controls.forEach(control => control.disabled = true);
  const errorBox = byId(dialog === editor ? "listing-error" : "detail-error");
  errorBox.textContent = "در حال ذخیره…";
  try {
    await api(id ? "listings/" + id : "listings", id ? "PATCH" : "POST", data);
    dialog.close();
    mine = true;
    category = "";
    byId("search").value = "";
    byId("notice").textContent = data.archived ? "آگهی بایگانی شد." : "آگهی ذخیره شد.";
    const pending = refresh();
    byId("catalog-title").focus();
    return pending;
  } catch (error) {
    errorBox.textContent = message(error);
  } finally {
    controls.forEach(control => control.disabled = false);
    saving = false;
  }
}

async function start() {
  try {
    user = await api("me");
  } catch (error) {
    byId("status").textContent = message(error);
    more.hidden = false;
    more.textContent = "تلاش دوباره";
    more.onclick = () => location.reload();
    return;
  }
  for (const dialog of [detail, editor]) {
    dialog.querySelector(".close").onclick = () => dialog.close();
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
  }
  byId("mode").hidden = byId("create").hidden = !user.canSell;
  byId("create").onclick = () => edit();
  byId("mode").onclick = () => {
    mine = !mine;
    byId("notice").textContent = "";
    return refresh();
  };
  for (const [value, [label]] of Object.entries({ "": ["همه"], ...categories })) {
    const button = element("button", label, "button secondary");
    button.value = value;
    button.onclick = () => {
      category = value;
      byId("notice").textContent = "";
      refresh();
    };
    byId("filters").append(button);
    if (value) byId("category").add(new Option(label, value));
  }
  const search = byId("search");
  search.disabled = false;
  let timer;
  search.oninput = () => {
    ++listVersion;
    clearTimeout(timer);
    more.hidden = true;
    grid.replaceChildren();
    byId("notice").textContent = "";
    byId("status").textContent = "در حال جست‌وجو…";
    timer = setTimeout(refresh, 250);
  };
  return refresh();
}

start();
