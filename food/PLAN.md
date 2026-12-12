# ET Spark customer app — grocery and food delivery

## Decisions (updated)
- **One platform, two categories:** Grocery (Carrefour and other shops) and Food (restaurants). One customer app, one cart, one account, one driver pool.
- **Launch both at the same time** in Addis Ababa.
- **Name:** ET Spark (separate customer app, bundle ID com.etspark.customer). Name is taken for a separate food app, so the food ordering lives under ET Spark.
- **Location:** this repo. The courier app (`mobile/`) and web panel (`web/`) for ET Spark stay unchanged. Shared Firebase project and Cloud Functions.
- **Payment at launch:** all methods shown in checkout. Cash on delivery is live; other methods show "Coming Soon".
- **Platforms:** customer web app, store web panel (grocery and restaurants), native customer app (Expo, iOS and Android).

## Build order
1. **Shared foundation** — store `category` (GROCERY | FOOD), catalog model, basket and checkout API, order types.
2. **Store panel** — catalog management (products for grocery, menus for food), opening hours, incoming orders, accept/decline, prep time for food.
3. **Customer app (web + native)** — browse by category, store page, basket, checkout (cash live, others "Coming Soon"), order tracking.
4. **Dispatch** — grocery: dispatch on accept. Food: dispatch so pickup matches the prep-ready time. Reuses the driver app.
5. **Pilot** — Addis Ababa, Carrefour plus a set of restaurants.

## Data model (draft)
- `stores/{id}` — existing collection, add `category` (GROCERY | FOOD), opening hours, prepMinutes (food default)
- `stores/{id}/catalogItems/{id}` — name, description, price (ETB), category label, available, photo URL. Grocery products and food menu items use the same shape; food items also have options.
- `carts/{customerUid}` — storeId, items[], updatedAt. One cart per customer, one store at a time.
- `orders` — existing collection, add `orderType` (GROCERY | FOOD), `items[]`, `subtotal`, `deliveryFee`, `total`, `paymentMethod`, `paymentStatus`, `prepMinutes` and `readyAt` (food only).

## Blocker
Cloud Functions deploys need active billing on `abay-clone-project-36721`.
