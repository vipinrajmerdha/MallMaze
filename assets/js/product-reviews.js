(function () {
  "use strict";

  const state = {
    product: null,
    data: null,
    sort: "recent",
    values: { rating: 0, title: "", body: "" },
    busy: false,
    message: "",
    messageType: ""
  };

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function starLine(rating) {
    const value = Math.max(0, Math.min(5, Number(rating || 0)));
    return `<span class="mm-review-stars" aria-label="${value.toFixed(1)} out of 5 stars">${[1, 2, 3, 4, 5].map((n) => `<span class="${n <= Math.round(value) ? "is-filled" : ""}" aria-hidden="true">★</span>`).join("")}</span>`;
  }

  function formatDate(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return "Recently";
    return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  function loginHref() {
    return `signin.html?next=${encodeURIComponent(`product.html?id=${state.product?.id || ""}#product-reviews`)}`;
  }

  function distribution(data) {
    const counts = data.rating_distribution || {};
    return [5, 4, 3, 2, 1].map((rating) => {
      const count = Number(counts[rating] || 0);
      const percent = Number(data.review_count || 0) ? Math.round(count * 100 / data.review_count) : 0;
      return `<div class="mm-review-dist-row"><span>${rating} <span aria-hidden="true">★</span></span><span class="mm-review-dist-track"><span style="width:${percent}%"></span></span><span>${count}</span></div>`;
    }).join("");
  }

  function reviewCards(reviews) {
    if (!reviews.length) return `<div class="mm-review-empty"><span class="mm-review-empty-icon" aria-hidden="true">✦</span><h3>No customer reviews yet</h3><p>Be the first shopper to share how this product worked for you.</p></div>`;
    return reviews.map((review) => `
      <article class="mm-review-card">
        <div class="mm-review-card-top">
          <div class="mm-review-avatar" aria-hidden="true">${esc(String(review.reviewer_name || "M").trim().slice(0, 1).toUpperCase())}</div>
          <div class="mm-review-author"><strong>${esc(review.reviewer_name || "MallMaze shopper")}</strong><span>${esc(formatDate(review.created_at))}</span></div>
          <span class="mm-review-verified"><span aria-hidden="true">✓</span> Verified purchase</span>
        </div>
        <div class="mm-review-card-rating">${starLine(review.rating)}<span>${Number(review.rating || 0)} out of 5</span></div>
        ${review.title ? `<h3 class="mm-review-card-title">${esc(review.title)}</h3>` : ""}
        <p class="mm-review-card-body">${esc(review.body)}</p>
        ${review.updated_at && review.updated_at !== review.created_at ? `<p class="mm-review-edited">Updated ${esc(formatDate(review.updated_at))}</p>` : ""}
      </article>`).join("");
  }

  function reviewForm(data) {
    if (!data.signed_in) {
      return `<div class="mm-review-eligibility"><span class="mm-review-eligibility-icon" aria-hidden="true">✎</span><div><h3>Share your experience</h3><p>Sign in and we’ll check your purchases so reviews stay tied to real orders.</p></div><a class="mm-review-signin" href="${esc(loginHref())}">Sign in</a></div>`;
    }
    if (!data.shopper_account) {
      return `<div class="mm-review-eligibility"><span class="mm-review-eligibility-icon" aria-hidden="true">✓</span><div><h3>Shopper reviews</h3><p>Product ratings are written from shopper accounts after a completed purchase.</p></div></div>`;
    }
    if (!data.can_review) {
      return `<div class="mm-review-eligibility"><span class="mm-review-eligibility-icon" aria-hidden="true">✓</span><div><h3>Reviews from verified buyers</h3><p>Complete a purchase of this product to rate it and help other shoppers decide.</p></div><a class="mm-review-orders-link" href="orders.html?view=customer">View my orders</a></div>`;
    }

    const rating = Number(state.values.rating || 0);
    const valueLabel = rating ? `${rating} out of 5 stars selected` : "Choose a star rating";
    return `<form class="mm-review-form" data-review-form novalidate>
      <div class="mm-review-form-heading"><div><span class="mm-review-eyebrow">Verified buyer</span><h3>${data.my_review ? "Update your review" : "Write a review"}</h3></div><span class="mm-review-one-per">One review per shopper</span></div>
      <label class="mm-review-label">Your rating</label>
      <div class="mm-review-rating-input" role="radiogroup" aria-label="Your rating" aria-describedby="mm-review-rating-help">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-label="${n} ${n === 1 ? "star" : "stars"}" aria-checked="${rating === n ? "true" : "false"}" data-review-rating="${n}" class="mm-review-star-choice ${n <= rating ? "is-selected" : ""}">★</button>`).join("")}
      </div>
      <p id="mm-review-rating-help" class="mm-review-hint" data-review-rating-label>${esc(valueLabel)}</p>
      <label class="mm-review-label" for="mm-review-title">Review title <span>Optional</span></label>
      <input id="mm-review-title" name="title" maxlength="100" autocomplete="off" placeholder="Sum it up in a few words" value="${esc(state.values.title)}" data-review-title>
      <label class="mm-review-label" for="mm-review-body">Your review</label>
      <textarea id="mm-review-body" name="body" rows="5" minlength="10" maxlength="1500" required placeholder="What did you like? How did it fit, work, or feel?" data-review-body>${esc(state.values.body)}</textarea>
      <div class="mm-review-form-foot"><span class="mm-review-hint">10–1,500 characters. Keep it useful and respectful.</span><span class="mm-review-count" data-review-count>${state.values.body.length}/1500</span></div>
      <div class="mm-review-form-actions"><p class="mm-review-form-message ${state.messageType ? `is-${esc(state.messageType)}` : ""}" data-review-message role="status" aria-live="polite">${esc(state.message)}</p><button type="submit" class="mm-review-submit" ${state.busy || !rating ? "disabled" : ""}>${state.busy ? "Saving…" : (data.my_review ? "Save changes" : "Post review")}</button></div>
    </form>`;
  }

  function render() {
    const root = document.getElementById("product-reviews");
    if (!root) return;
    const data = state.data;
    if (!data) {
      root.innerHTML = `<div class="mm-reviews-loading"><span></span><div><strong>Customer reviews</strong><small>Loading ratings and verified buyer feedback…</small></div></div>`;
      return;
    }
    const average = Number(data.average_rating || 0);
    const count = Number(data.review_count || 0);
    const more = Boolean(data.pagination?.has_more);
    root.innerHTML = `
      <div class="mm-reviews-heading"><div><span class="mm-review-eyebrow">Real shopper feedback</span><h2>Ratings &amp; reviews</h2><p>Only completed buyers can post a verified review.</p></div><a href="#mm-review-form" class="mm-review-jump">${data.can_review ? "Write a review ↓" : "See how reviews work ↓"}</a></div>
      <div class="mm-review-overview">
        <div class="mm-review-score"><strong>${count ? average.toFixed(1) : "—"}</strong>${count ? starLine(average) : `<span class="mm-review-no-stars">Not rated yet</span>`}<span>${count} ${count === 1 ? "review" : "reviews"}</span></div>
        <div class="mm-review-distribution" aria-label="Rating distribution">${distribution(data)}</div>
        <div class="mm-review-trust"><span aria-hidden="true">✓</span><strong>Verified purchases</strong><p>Ratings are linked to delivered orders or recorded, paid in-store sales.</p></div>
      </div>
      <div class="mm-review-content">
        <div class="mm-review-list-heading"><div><h3>Customer reviews</h3><span>${count} verified ${count === 1 ? "review" : "reviews"}</span></div><label class="mm-review-sort-label">Sort by <select data-review-sort aria-label="Sort customer reviews"><option value="recent" ${state.sort === "recent" ? "selected" : ""}>Most recent</option><option value="highest" ${state.sort === "highest" ? "selected" : ""}>Highest rating</option><option value="lowest" ${state.sort === "lowest" ? "selected" : ""}>Lowest rating</option></select></label></div>
        <div class="mm-review-list">${reviewCards(data.reviews || [])}</div>
        ${more ? `<button type="button" class="mm-review-more" data-review-more>Show more reviews</button>` : ""}
      </div>
      <div id="mm-review-form" class="mm-review-form-wrap">${reviewForm(data)}</div>`;

    const pdpRating = document.querySelector(".mm-pdp-rating");
    if (pdpRating) {
      if (count) pdpRating.innerHTML = `<span class="mm-pdp-rating-pill">${average.toFixed(1)} ★</span><span>${count} verified ${count === 1 ? "review" : "reviews"}</span>`;
      else pdpRating.remove();
    }
  }

  async function load(append) {
    const api = window.MM_API;
    if (!api?.productReviews) {
      const root = document.getElementById("product-reviews");
      if (root) root.innerHTML = `<div class="mm-review-load-error"><strong>Reviews are temporarily unavailable.</strong><span>Please refresh in a moment.</span></div>`;
      return;
    }
    const offset = append ? (state.data?.reviews?.length || 0) : 0;
    try {
      const next = await api.productReviews(state.product.id, { sort: state.sort, limit: 8, offset });
      if (append && state.data) next.reviews = [...(state.data.reviews || []), ...(next.reviews || [])];
      state.data = next;
      if (next.my_review && !state.values.rating) {
        state.values = { rating: Number(next.my_review.rating || 0), title: next.my_review.title || "", body: next.my_review.body || "" };
      }
      state.message = "";
      state.messageType = "";
      render();
    } catch (error) {
      const root = document.getElementById("product-reviews");
      if (root) root.innerHTML = `<div class="mm-review-load-error"><strong>Couldn’t load customer reviews.</strong><span>${esc(error?.message || "Check your connection and try again.")}</span><button type="button" data-review-retry>Try again</button></div>`;
    }
  }

  function updateFormValues(root) {
    const title = root.querySelector("[data-review-title]");
    const body = root.querySelector("[data-review-body]");
    if (title) state.values.title = title.value;
    if (body) {
      state.values.body = body.value;
      const counter = root.querySelector("[data-review-count]");
      if (counter) counter.textContent = `${body.value.length}/1500`;
    }
  }

  async function submit(root) {
    if (state.busy) return;
    updateFormValues(root);
    if (!state.values.rating) {
      state.message = "Choose a star rating first.";
      state.messageType = "error";
      render();
      return;
    }
    state.busy = true;
    state.message = "";
    render();
    try {
      const result = await window.MM_API.submitProductReview({
        product_id: state.product.id,
        rating: state.values.rating,
        title: state.values.title,
        body: state.values.body
      });
      state.values = { rating: Number(result.review.rating || 0), title: result.review.title || "", body: result.review.body || "" };
      state.message = result.updated ? "Your review has been updated." : "Thanks for sharing your experience.";
      state.messageType = "success";
      state.busy = false;
      await load(false);
      state.message = result.updated ? "Your review has been updated." : "Thanks for sharing your experience.";
      state.messageType = "success";
      render();
    } catch (error) {
      state.busy = false;
      state.message = error?.message || "Your review could not be saved. Please try again.";
      state.messageType = "error";
      render();
    }
  }

  function bind() {
    const root = document.getElementById("product-reviews");
    if (!root || root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    root.addEventListener("click", (event) => {
      const star = event.target.closest("[data-review-rating]");
      if (star) {
        state.values.rating = Number(star.dataset.reviewRating || 0);
        render();
        root.querySelector(`[data-review-rating="${state.values.rating}"]`)?.focus();
        return;
      }
      if (event.target.closest("[data-review-more]")) { load(true); return; }
      if (event.target.closest("[data-review-retry]")) load(false);
    });
    root.addEventListener("input", (event) => {
      if (event.target.matches("[data-review-body], [data-review-title]")) updateFormValues(root);
    });
    root.addEventListener("change", (event) => {
      if (!event.target.matches("[data-review-sort]")) return;
      state.sort = event.target.value;
      load(false);
    });
    root.addEventListener("keydown", (event) => {
      const star = event.target.closest("[data-review-rating]");
      if (!star || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 1 : event.key === "End" ? 5 : Math.max(1, Math.min(5, Number(star.dataset.reviewRating) + (event.key === "ArrowRight" ? 1 : -1)));
      state.values.rating = next;
      render();
      root.querySelector(`[data-review-rating="${next}"]`)?.focus();
    });
    root.addEventListener("submit", (event) => {
      if (!event.target.matches("[data-review-form]")) return;
      event.preventDefault();
      submit(root);
    });
  }

  window.MM_PRODUCT_REVIEWS = {
    mount(product) {
      if (!product?.id) return;
      state.product = product;
      state.data = null;
      state.values = { rating: 0, title: "", body: "" };
      state.message = "";
      state.messageType = "";
      bind();
      render();
      load(false);
    }
  };
})();
