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
let searchTimer;
let detailVersion = 0;
let saving = false;

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

async function api(path, method = "GET", data, photos = null) {
  const headers = data ? { "X-CSRF-Token": user.csrf } : {};
  let body = JSON.stringify(data);
  if (photos !== null) {
    body = new FormData();
    body.append("listing", JSON.stringify(data));
    if (method === "PATCH") {
      body.append("keepPhotoIds", JSON.stringify(photos.filter(entry => entry.id).map(entry => entry.id)));
    }
    for (const entry of photos) if (entry.file) body.append("photos", entry.file);
  } else if (data) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch("/api/" + path, {
    method,
    headers, body,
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

function photoUrls(item) {
  return (item?.photoIds ?? []).map(id => "/api/listings/" + item.id + "/photos/" + id);
}

function picture(src, alt) {
  const img = element("img", "");
  img.alt = alt;
  img.src = src;
  return img;
}

function gallery(item) {
  const urls = photoUrls(item);
  if (!urls.length) return;
  const view = picture(urls[0], item.title + "، عکس ۱");
  view.className = "full-photo";
  byId("content").append(view);
  if (urls.length === 1) return;
  const row = element("div", "", "photo-row");
  urls.forEach((url, i) => {
    const button = element("button", "");
    const label = "عکس " + formatter.format(i + 1);
    button.append(picture(url, label));
    button.setAttribute("aria-pressed", String(i === 0));
    button.onclick = () => {
      view.src = url;
      view.alt = item.title + "، " + label;
      for (const option of row.children) option.setAttribute("aria-pressed", String(button === option));
    };
    row.append(button);
  });
  byId("content").append(row);
}

function card(item) {
  const article = element("article", "", "card");
  const art = element("div", "", "product-media is-fallback " + item.category);
  art.setAttribute("aria-hidden", "true");
  const cover = photoUrls(item)[0];
  const availability = item.archived ? "بایگانی‌شده" :
    item.stock ? formatter.format(item.stock) + " عدد موجود" : "ناموجود";
  const badge = element("span", availability, "availability" + (item.archived || !item.stock ? " inactive" : ""));
  const fallback = element("span", categories[item.category][1]);
  if (cover) {
    const image = picture(cover, "");
    image.loading = "lazy";
    image.onerror = () => art.replaceChildren(fallback);
    art.append(image);
  } else {
    art.append(fallback);
  }
  const content = element("div", "", "card-content");
  const heading = element("h3", "");
  const button = element("button", item.title, "card-trigger");
  button.onclick = () => showDetail(item.id);
  heading.append(button);
  const meta = element("div", "", "card-meta");
  meta.append(element("span", categories[item.category][0]), badge);
  const foot = element("div", "", "card-foot");
  foot.append(price(item), element("bdi", item.seller, "listing-meta"));
  content.append(meta, heading, foot);
  article.append(art, content);
  return article;
}

async function load(cursor = null) {
  const version = ++listVersion;
  const filtered = Boolean(category || byId("search").value.trim());
  byId("reset-filters").hidden = !filtered;
  byId("empty-action").hidden = true;
  if (cursor == null) byId("result-count").textContent = "";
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
    const count = grid.children.length;
    byId("result-count").textContent = count ? formatter.format(count) + " آگهی" +
      (result.nextCursor == null ? "" : " نمایش داده شده") : "";
    byId("status").textContent = count ? "" : filtered ? "با این جست‌وجو و دسته‌بندی آگهی‌ای پیدا نشد." :
      mine ? "هنوز آگهی ثبت نکرده‌اید." : "هنوز آگهی‌ای در بازارچه نیست.";
    byId("empty-action").hidden = Boolean(count || filtered || !user.canSell);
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
  clearTimeout(searchTimer);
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
  byId("comments").hidden = true;
  byId("detail-title").textContent = "در حال دریافت آگهی…";
  byId("content").replaceChildren();
  byId("owner").hidden = true;
  byId("detail-error").textContent = "";
  byId("photo-access").hidden = true;
  byId("retry-detail").hidden = true;
  byId("report-listing").hidden = true;
  byId("report-feedback").textContent = "";
  if (!detail.open) detail.showModal();
  detail.scrollTop = 0;
  try {
    const item = await api("listings/" + id);
    if (version !== detailVersion || !detail.open) return;
    byId("detail-title").textContent = item.title;
    gallery(item);
    const access = byId("photo-access");
    access.hidden = !item.photoIds?.length;
    access.textContent = item.archived ? "این آگهی بایگانی شده و فقط شما می‌توانید عکس‌هایش را ببینید." :
      "همهٔ اعضای واردشده عکس‌ها را می‌بینند. فقط فروشندهٔ این آگهی می‌تواند آن‌ها را تغییر دهد.";
    const contact = element("p", "ایمیل سازمانی ");
    contact.append(element("bdi", item.contact_ref || "هنوز ثبت نشده"));
    byId("content").append(element("p", summary(item), "muted"), price(item),
      element("p", item.description, "description"), element("p", "فروشنده " + item.seller), contact);
    if (!item.mine && !item.archived) {
      byId("report-listing").hidden = false;
      byId("report-listing").onclick = () => openReport({listingId:id});
    }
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
    if (!item.archived) await showComments(id, version);
  } catch (error) {
    if (version !== detailVersion) return;
    byId("retry-detail").hidden = false;
    byId("retry-detail").onclick = () => showDetail(id);
    byId("detail-title").textContent = "دریافت آگهی ناموفق بود";
    byId("detail-error").textContent = message(error);
  }
}

const reportDialog = byId("report-dialog");
let reportTarget;
let reportSending = false;
function openReport(target) {
  reportTarget = target;
  byId("report-form").reset();
  byId("report-error").textContent = "";
  byId("report-feedback").textContent = "";
  reportDialog.showModal();
}
byId("report-cancel").onclick = () => { if (!reportSending) reportDialog.close(); };
reportDialog.oncancel = event => { if (reportSending) event.preventDefault(); };
byId("report-form").onsubmit = async event => {
  event.preventDefault();
  if (reportSending || !reportTarget) return;
  reportSending = true;
  byId("report-submit").disabled = byId("report-cancel").disabled = true;
  byId("report-error").textContent = "";
  try {
    await api("reports", "POST", {...reportTarget, reason:byId("report-reason").value,
      note:byId("report-note").value.trim()});
    reportDialog.close();
    byId("report-feedback").textContent = "گزارش برای رسیدگی ثبت شد.";
  } catch (error) {
    byId("report-error").textContent = message(error);
  } finally {
    reportSending = false;
    byId("report-submit").disabled = byId("report-cancel").disabled = false;
  }
};

const commentDate = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" });

function commentRow(comment, listingId) {
  const row = element("li", "");
  row.tabIndex = -1;
  const header = element("div", "", "comment-meta");
  header.append(element("bdi", comment.author));
  if (comment.mine) header.append(element("small", "شما"));
  if (comment.isSeller) header.append(element("span", "فروشنده", "seller-badge"));
  const time = element("time", commentDate.format(new Date(comment.createdAt)));
  time.dateTime = comment.createdAt;
  header.append(time);
  const text = element("p", comment.body);
  text.dir = "auto";
  row.append(header, text);
  if (!comment.mine) {
    const report = element("button", "گزارش نظر", "button secondary");
    report.type = "button";
    report.onclick = () => openReport({listingId, commentId:comment.id});
    row.append(report);
  }
  return row;
}

function showComments(id, version) {
  const active = () => detail.open && version === detailVersion;
  const path = "listings/" + id + "/comments";
  const list = byId("comment-list");
  const older = byId("comment-more");
  const status = byId("comment-status");
  const input = byId("comment-text");
  const errorBox = byId("comment-error");
  const result = byId("comment-result");
  const count = byId("comment-count");
  const seen = new Set();
  let loading = false;
  byId("comments").hidden = false;
  list.replaceChildren();
  input.value = "";
  input.oninput = () => {
    errorBox.textContent = result.textContent = "";
    const size = Array.from(input.value.trim()).length;
    count.textContent = formatter.format(size) + " از ۵۰۰ نویسه";
    count.className = size > 500 ? "error" : "";
  };
  input.oninput();

  async function loadPage(cursor) {
    if (!active() || loading) return;
    loading = true;
    older.hidden = true;
    status.textContent = "در حال دریافت نظرها…";
    try {
      const page = await api(cursor == null ? path : path + "?cursor=" + encodeURIComponent(cursor));
      if (!active()) return;
      const rows = [];
      for (const comment of page.items) {
        if (seen.has(comment.id)) continue;
        rows.push(commentRow(comment, id));
        seen.add(comment.id);
      }
      list.append(...rows);
      status.textContent = seen.size ? "" : "هنوز نظری ثبت نشده است.";
      older.textContent = "نظرهای قدیمی‌تر";
      older.hidden = page.nextCursor == null;
      older.onclick = () => loadPage(page.nextCursor);
      if (cursor != null) rows[0]?.focus();
    } catch (error) {
      if (!active()) return;
      status.textContent = message(error);
      older.textContent = "تلاش دوباره";
      older.hidden = false;
      older.onclick = () => loadPage(cursor);
    } finally {
      loading = false;
    }
  }

  byId("comment-form").onsubmit = async event => {
    event.preventDefault();
    if (saving || !active()) return;
    const body = input.value.trim();
    if (!body || Array.from(body).length > 500) {
      errorBox.textContent = "متن نظر باید بین ۱ تا ۵۰۰ نویسه باشد.";
      input.focus();
      return;
    }
    saving = true;
    const controls = [input, byId("comment-submit"), byId("edit"), byId("archive"), detail.querySelector(".close")];
    controls.forEach(control => control.disabled = true);
    result.textContent = "در حال ارسال…";
    errorBox.textContent = "";
    try {
      const comment = await api(path, "POST", { body });
      if (!active()) return;
      if (!seen.has(comment.id)) {
        list.prepend(commentRow(comment, id));
        seen.add(comment.id);
      }
      if (!loading && older.hidden) status.textContent = "";
      input.value = "";
      input.oninput();
      result.textContent = "نظر شما ثبت شد.";
    } catch (error) {
      if (!active()) return;
      result.textContent = "";
      errorBox.textContent = message(error);
    } finally {
      saving = false;
      controls.forEach(control => control.disabled = false);
      if (active()) input.focus();
    }
  };
  return loadPage(null);
}

function integer(value) {
  const digits = value.trim().replace(/[۰-۹٠-٩]/g, digit => digit.charCodeAt(0) & 15);
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

function photoPicker(item) {
  const input = byId("photos");
  const add = byId("add-photos");
  const undo = byId("undo-photos");
  const clear = byId("clear-photos");
  const status = byId("photo-status");
  const original = photoUrls(item).map((src,i) => ({src, id:item.photoIds[i]}));
  let entries = [...original];
  let checking = false;
  let closed = false;

  function changed() {
    return entries.length !== original.length || entries.some((entry,i) => entry !== original[i]);
  }

  function render() {
    add.hidden = entries.length === 3;
    add.disabled = byId("save").disabled = checking;
    undo.hidden = !changed();
    clear.hidden = !entries.length;
    clear.disabled = undo.disabled = checking;
    status.textContent = checking ? "در حال بررسی عکس‌ها…" :
      formatter.format(entries.length) + " از ۳ عکس" + (changed() ? " · تغییرات با ذخیرهٔ آگهی اعمال می‌شوند." : "");
    byId("preview").replaceChildren(...entries.map((entry,i) => {
      const tile = element("div", "");
      const label = i === 0 ? "عکس اصلی" : "عکس " + formatter.format(i+1);
      const remove = element("button", "حذف");
      remove.type = "button";
      remove.disabled = checking;
      remove.setAttribute("aria-label", "حذف " + label);
      remove.onclick = () => {
        replace(entries.filter(other => other !== entry));
        add.focus();
      };
      tile.append(picture(entry.src, label), remove);
      return tile;
    }));
  }

  function replace(next) {
    for (const entry of entries) {
      if (entry.file && !next.includes(entry)) URL.revokeObjectURL(entry.src);
    }
    entries = next;
    byId("listing-error").textContent = "";
    render();
  }

  add.onclick = () => input.click();
  undo.onclick = () => replace([...original]);
  clear.onclick = () => {
    if (confirm("با ذخیرهٔ این آگهی همهٔ عکس‌ها حذف شوند؟")) replace([]);
  };
  input.onchange = async () => {
    const files = Array.from(input.files);
    input.value = "";
    if (!files.length || checking) return;
    checking = true;
    render();
    byId("listing-error").textContent = "";
    const pending = [];
    try {
      if (entries.length + files.length > 3) throw new Error("حداکثر ۳ عکس مجاز است. عکس‌های قبلی حفظ شدند.");
      for (const file of files) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
            !file.size || file.size > 5 * 1024 * 1024) throw new Error("قالب یا حجم عکس مجاز نیست.");
        const src = URL.createObjectURL(file);
        pending.push({src,file});
        const image = picture(src, "");
        await image.decode();
        if (closed) return;
        if (image.naturalWidth * image.naturalHeight > 16000000 ||
            Math.max(image.naturalWidth,image.naturalHeight) > 16384) {
          throw new Error("ابعاد عکس بیش از حد مجاز است.");
        }
      }
      entries.push(...pending);
      pending.length = 0;
    } catch (error) {
      if (!closed) byId("listing-error").textContent = error.name === "Error" ? error.message : "عکس قابل خواندن نیست.";
    } finally {
      for (const entry of pending) URL.revokeObjectURL(entry.src);
      checking = false;
      if (!closed) render();
    }
  };
  editor.onclose = () => {
    closed = true;
    for (const entry of entries) if (entry.file) URL.revokeObjectURL(entry.src);
    entries = [];
    byId("preview").replaceChildren();
  };
  render();
  return {
    get files() { return changed() ? entries : null; },
    get checking() { return checking; },
  };
}

function fieldError(key, text) {
  byId(key + "-error").textContent = text;
  byId(key).setAttribute("aria-invalid", String(Boolean(text)));
}

function edit(item) {
  for (const key of ["title", "description", "price", "stock", "contact_ref"]) {
    fieldError(key, "");
    byId(key).oninput = () => {
      fieldError(key, "");
      byId("listing-error").textContent = "";
    };
  }
  const photos = photoPicker(item);
  byId("editor-title").textContent = item ? "ویرایش آگهی" : "آگهی جدید";
  byId("save").textContent = item ? "ذخیرهٔ تغییرات" : "ثبت آگهی";
  byId("listing-error").textContent = "";
  byId("title").value = item?.title ?? "";
  byId("category").value = item?.category ?? "food";
  byId("description").value = item?.description ?? "";
  byId("contact_ref").value = item?.contact_ref ?? "";
  byId("price").value = item?.price_toman ?? "";
  byId("stock").value = item?.stock ?? "";
  byId("listing-form").onsubmit = event => {
    event.preventDefault();
    if (photos.checking) return;
    const data = {
      title: byId("title").value.trim(),
      category: byId("category").value,
      description: byId("description").value.trim(),
      price_toman: integer(byId("price").value),
      stock: integer(byId("stock").value),
      contact_ref: byId("contact_ref").value.trim(),
    };
    const errors = {
      title: data.title ? "" : "عنوان آگهی را بنویسید.",
      description: data.description ? "" : "توضیحات آگهی را بنویسید.",
      contact_ref: data.contact_ref && [...data.contact_ref].length <= 120 ? "" : "ایمیل سازمانی را بنویسید.",
      price: data.price_toman >= 1 && data.price_toman <= 1000000000 ? "" : "قیمت باید از ۱ تا ۱٬۰۰۰٬۰۰۰٬۰۰۰ تومان باشد.",
      stock: data.stock >= 0 && data.stock <= 10000 ? "" : "موجودی باید از صفر تا ۱۰٬۰۰۰ باشد.",
    };
    for (const [key, text] of Object.entries(errors)) fieldError(key, text);
    const first = Object.keys(errors).find(key => errors[key]);
    if (first) {
      byId("listing-error").textContent = "لطفاً موارد مشخص‌شده را اصلاح کنید.";
      byId(first).focus();
    } else {
      return save(editor, item?.id, data, photos.files);
    }
  };
  editor.showModal();
  byId("title").focus();
}

async function save(dialog, id, data, photos = null) {
  if (saving) return;
  saving = true;
  const controls = dialog.querySelectorAll("button,input,textarea,select");
  controls.forEach(control => control.disabled = true);
  const errorBox = byId(dialog === editor ? "listing-error" : "detail-error");
  errorBox.textContent = "در حال ذخیره…";
  try {
    await api(id ? "listings/" + id : "listings", id ? "PATCH" : "POST", data, photos);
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
  if (user.contactDomain) byId("contact-help").textContent += " دامنهٔ مجاز " + user.contactDomain;
  byId("mode").hidden = byId("create").hidden = !user.canSell;
  byId("account-name").textContent = user.displayName;
  byId("account-role").textContent = user.canSell ? "فروشنده" : "بیننده";
  byId("empty-action").onclick = byId("create").onclick = () => edit();
  byId("reset-filters").onclick = () => {
    category = "";
    byId("search").value = "";
    byId("search").focus();
    return refresh();
  };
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
      return refresh();
    };
    byId("filters").append(button);
    if (value) byId("category").add(new Option(label, value));
  }
  const search = byId("search");
  search.disabled = false;
  search.oninput = () => {
    ++listVersion;
    clearTimeout(searchTimer);
    byId("result-count").textContent = "";
    byId("empty-action").hidden = true;
    more.hidden = true;
    grid.replaceChildren();
    byId("notice").textContent = "";
    byId("status").textContent = "در حال جست‌وجو…";
    searchTimer = setTimeout(refresh, 250);
  };
  return refresh();
}

start();
