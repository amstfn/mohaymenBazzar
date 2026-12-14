"use strict";

const categories = {
  food: { label: "خوراکی", icon: "🍒" },
  handmade: { label: "دست‌ساز", icon: "☕" },
  personal: { label: "کالای شخصی", icon: "🎧" },
};

const listings = [
  {
    title: "مربای آلبالوی خانگی",
    category: "food",
    price: 185000,
    quantity: 6,
    seller: "نازنین",
    description: "مربای آلبالو با تکه‌های کامل میوه. وزن هر شیشه ۳۵۰ گرم است.",
    comments: ["آیا امکان تحویل در دفتر هست؟"],
    photos: ["catalog-samples.png"],
    sample: true,
  },
  {
    title: "ماگ سرامیکی دست‌ساز",
    category: "handmade",
    price: 320000,
    quantity: 3,
    seller: "سارا",
    description: "ماگ لعاب‌دار برای چای و قهوه. رنگ هر ماگ اندکی متفاوت است.",
    comments: [],
    photos: ["catalog-samples.png"],
    sample: true,
  },
  {
    title: "هدفون بی‌سیم",
    category: "personal",
    price: 1250000,
    quantity: 1,
    seller: "علی",
    description: "هدفون کارکرده و سالم، همراه با کابل شارژ. امکان بررسی حضوری در دفتر وجود دارد.",
    comments: [],
    photos: ["catalog-samples.png"],
    sample: true,
  },
];

const formatter = new Intl.NumberFormat("fa-IR");
const formatPrice = (value) => formatter.format(value) + " تومان";
const find = (id) => document.getElementById(id);
const search = find("search");
const filters = find("filters");
const mode = find("mode");
const detail = find("detail");
const editor = find("editor");
const categoryInput = find("category");
const commentForm = find("comment-form");
const listingForm = find("listing-form");

let activeCategory = "all";
let showingMine = false;
let currentListing;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function normalizeText(value) {
  return value.trim().replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/‌/g, " ").toLocaleLowerCase("fa");
}

function readInteger(value) {
  const digits = value.trim().replace(/[۰-۹]/g, (digit) => "۰۱۲۳۴۵۶۷۸۹".indexOf(digit))
    .replace(/[٠-٩]/g, (digit) => "٠١٢٣٤٥٦٧٨٩".indexOf(digit));
  if (!/^\d+$/.test(digits)) return NaN;
  return Number(digits);
}

function stockLabel(quantity) {
  return quantity > 0 ? formatter.format(quantity) + " عدد موجود" : "ناموجود";
}

function productMedia(listing, photo, eager = false) {
  const image = element("div", "product-media " + listing.category);
  if (listing.sample) image.classList.add("sample");
  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = listing.title;
    img.loading = eager ? "eager" : "lazy";
    image.append(img);
  } else {
    image.classList.add("is-fallback");
    image.setAttribute("aria-hidden", "true");
    image.append(element("span", "", categories[listing.category].icon));
  }
  return image;
}

function buildCard(listing) {
  const card = element("article", "card");
  const content = element("div", "card-content");
  const heading = element("h3");
  const trigger = element("button", "card-trigger", listing.title);
  trigger.type = "button";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.addEventListener("click", () => openDetail(listing));
  heading.append(trigger);
  content.append(
    element("p", "listing-meta", categories[listing.category].label + " · " + stockLabel(listing.quantity)),
    heading,
    element("strong", "price", formatPrice(listing.price)),
  );
  card.append(productMedia(listing, listing.photos[0]), content);
  return card;
}

function renderCatalog() {
  const term = normalizeText(search.value);
  const matches = listings.filter((listing) => {
    return (!showingMine || listing.mine)
      && (activeCategory === "all" || listing.category === activeCategory)
      && normalizeText(listing.title + " " + listing.description).includes(term);
  });
  find("listings").replaceChildren(...matches.map(buildCard));
  const empty = find("empty");
  empty.hidden = matches.length > 0;
  empty.textContent = showingMine && !term && activeCategory === "all"
    ? "آگهی‌های شما اینجا نمایش داده می‌شوند."
    : "آگهی‌ای با این جست‌وجو پیدا نشد.";
  find("catalog-status").textContent = formatter.format(matches.length) + " آگهی پیدا شد.";
  filters.querySelectorAll("button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.category === activeCategory));
  });
}

function changeMode(mine) {
  showingMine = mine;
  activeCategory = "all";
  search.value = "";
  mode.setAttribute("aria-pressed", String(mine));
  mode.textContent = mine ? "همهٔ آگهی‌ها" : "آگهی‌های من";
  find("catalog-title").textContent = mine ? "آگهی‌های من" : "تازه‌ترین آگهی‌ها";
  renderCatalog();
}

function renderComments() {
  const comments = currentListing.comments.length ? currentListing.comments : ["هنوز نظری ثبت نشده است."];
  find("comments-list").replaceChildren(...comments.map((comment) => element("li", "", comment)));
}

function openDetail(listing) {
  currentListing = listing;
  find("detail-title").textContent = listing.title;
  find("detail-meta").textContent = [categories[listing.category].label, stockLabel(listing.quantity), listing.seller].join(" · ");
  find("detail-price").textContent = formatPrice(listing.price);
  find("detail-description").textContent = listing.description;
  const photos = listing.photos.length ? listing.photos : [undefined];
  find("detail-photos").replaceChildren(...photos.map((photo) => productMedia(listing, photo, true)));
  renderComments();
  commentForm.reset();
  find("comment-status").textContent = "";
  detail.showModal();
}

for (const [key, category] of Object.entries({ all: { label: "همه" }, ...categories })) {
  const button = element("button", "button secondary", category.label);
  button.type = "button";
  button.dataset.category = key;
  button.addEventListener("click", () => {
    activeCategory = key;
    renderCatalog();
  });
  filters.append(button);
  if (key !== "all") categoryInput.add(new Option(category.label, key));
}

search.addEventListener("input", renderCatalog);
mode.addEventListener("click", () => changeMode(!showingMine));
find("create").addEventListener("click", () => editor.showModal());
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => find(button.dataset.close).close());
});

commentForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const comment = new FormData(commentForm).get("comment").trim();
  if (!comment) {
    find("comment-status").textContent = "متن نظر را وارد کنید.";
    find("comment-text").focus();
    return;
  }
  currentListing.comments.push(comment);
  renderComments();
  commentForm.reset();
  find("comment-status").textContent = "نظر در این پیش‌نمایش ثبت شد.";
});

listingForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(listingForm);
  const title = fields.get("title").trim();
  const description = fields.get("description").trim();
  const category = fields.get("category");
  const price = readInteger(fields.get("price"));
  const quantity = readInteger(fields.get("quantity"));
  const files = Array.from(find("photos").files);
  const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  const error = find("listing-error");
  if (!title || !description || !Object.hasOwn(categories, category)) {
    error.textContent = "نام، دسته و توضیح کالا را وارد کنید.";
    return;
  }
  if (!Number.isSafeInteger(price) || price < 1 || price > 1000000000
      || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 10000) {
    error.textContent = "قیمت باید بین ۱ تا ۱٬۰۰۰٬۰۰۰٬۰۰۰ تومان و موجودی بین صفر تا ۱۰٬۰۰۰ باشد.";
    return;
  }
  if (files.length > 3 || files.some((file) => !imageTypes.has(file.type) || file.size > 5 * 1024 * 1024 || !file.size)) {
    error.textContent = "حداکثر ۳ تصویر با قالب و حجم مجاز انتخاب کنید.";
    return;
  }
  listings.unshift({
    title, description, price, quantity, category,
    mine: true,
    seller: "شما",
    comments: [],
    photos: files.map((file) => URL.createObjectURL(file)),
  });
  listingForm.reset();
  error.textContent = "";
  editor.close();
  changeMode(true);
  find("catalog-title").focus();
});

renderCatalog();
