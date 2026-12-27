export const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export const diets = { veg: "Veg", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-Veg" } as const;

export type Diet = keyof typeof diets;
export type Profile = {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address: string | null;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
  created_at: string;
};
export type ProfilePatch = Partial<Pick<Profile,
  "name" | "city" | "address" | "lat" | "lng" | "diet" | "allergens" | "default_budget"
>>;
export type LoginRequest = { email: string; password: string };
export type SignupChallenge = { challenge_id: string; email: string };
export type SignupRequest = ProfilePatch & LoginRequest & Pick<Profile, "name" | "city"> &
  SignupChallenge & { code: string };
export type EvaluationRequest = Pick<Profile, "city" | "diet" | "allergens"> & { budget: number };
export type TokenResponse = { token: string };

export type MenuFilters = Partial<{
  category: NonNullable<DishSummary["category"]>;
  flavor: NonNullable<DishSummary["flavor_tags"]>[number];
  query: string;
  diet: Diet;
  exclude_allergens: string[];
  min_price: number;
  max_price: number;
  max_eta_minutes: number;
  min_spice_level: number;
  veg_type: DishSummary["veg_type"];
  max_spice_level: number;
  include_milder_alternatives: boolean;
  limit: number;
}>;
export type SearchFilters = MenuFilters & Partial<{
  city: string;
  cuisine: string;
  min_rating: number;
  open_only: boolean;
  open_at: string;
  budget: number;
}>;
export type DishSummary = {
  category?: "main" | "side" | "snack" | "dessert" | null;
  flavor_tags?: ("savoury" | "sweet" | "tangy")[];
  id: string;
  name: string;
  price: number;
  eta_minutes: number | null;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  description: string | null;
};
export type RestaurantSummary = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  deliverable: boolean;
  open_hours: string;
  eta_minutes: number | null;
  description: string | null;
};
export type SearchResult = {
  restaurants: (RestaurantSummary & { dishes: DishSummary[] })[];
  milder_alternatives?: (RestaurantSummary & { dishes: DishSummary[] })[];
};
export type MenuResult = { restaurant: RestaurantSummary; dishes: DishSummary[] };

export type CartLine = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};
export type SetCartItem = { dish_id: string; quantity: number };
export type CartView = {
  restaurant_id: string | null;
  items: CartLine[];
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
};
export type OrderPreview = CartView & {
  restaurant_id: string;
  confirmation_id: string;
  requires_high_value_confirm: boolean;
  expires_at: string;
  eta_minutes: number;
};
const orderStatuses = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = typeof orderStatuses[number];
export type OrderView = CartView & {
  restaurant_id: string;
  id: string;
  status: OrderStatus;
  eta_minutes: number;
  created_at: string;
  updated_at: string;
};

export function isOrderView(value: unknown): value is OrderView {
  if (!value || typeof value !== "object") return false;
  const order = value as Partial<OrderView>;
  return typeof order.id === "string" && typeof order.restaurant_id === "string" &&
    order.status !== undefined && orderStatuses.includes(order.status) &&
    typeof order.created_at === "string" && Number.isFinite(Date.parse(order.created_at)) &&
    typeof order.updated_at === "string" && Number.isFinite(Date.parse(order.updated_at)) &&
    [order.eta_minutes, order.subtotal, order.delivery_fee, order.total_amount].every(Number.isFinite) &&
    Array.isArray(order.items) && order.items.every((item) =>
      item && typeof item.dish_id === "string" && typeof item.name === "string" &&
      [item.quantity, item.unit_price, item.line_total].every(Number.isFinite),
    );
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const expiredSessionListeners = new Set<(token: string) => void>();

export function onExpiredSession(listener: (token: string) => void) {
  expiredSessionListeners.add(listener);
  return () => { expiredSessionListeners.delete(listener); };
}

export function notifyExpiredSession(token: string) {
  for (const listener of expiredSessionListeners) listener(token);
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: object;
  token?: string;
  signal?: AbortSignal;
  accept?: string;
};

export async function backendRequest(path: string, options: RequestOptions = {}): Promise<Response> {
  const { method = "GET", body, token, signal, accept = "application/json" } = options;
  const headers = new Headers({ Accept: accept });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`/api/backend${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal, cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "Couldn’t reach Twiggy. Check your connection and try again.");
  }

  if (response.ok) return response;
  if (response.status === 401 && token) notifyExpiredSession(token);

  const payload = await response.json().catch(() => null);
  const detail: unknown = payload?.detail;
  const fallback = response.status >= 500
    ? "Twiggy is temporarily unavailable. Please try again."
    : `Twiggy couldn’t complete the request (${response.status}).`;
  if (typeof detail === "string") throw new ApiError(response.status, detail);
  if (Array.isArray(detail)) {
    const first = detail[0];
    const field = first?.loc?.at(-1);
    throw new ApiError(response.status, typeof first?.msg === "string"
      ? `${typeof field === "string" && field !== "body" ? `${field.replaceAll("_", " ")}: ` : ""}${first.msg}`
      : fallback);
  }
  if (detail && typeof detail === "object" && "message" in detail && typeof detail.message === "string") {
    throw new ApiError(response.status, detail.message,
      "code" in detail && typeof detail.code === "string" ? detail.code : undefined);
  }
  throw new ApiError(response.status, fallback);
}

async function json<T>(path: string, options?: RequestOptions): Promise<T> {
  return (await backendRequest(path, options)).json();
}

export const orderPath = (id: string) => `/orders/${encodeURIComponent(id)}`;

function withQuery(path: string, filters?: SearchFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters ?? {})) {
    if (Array.isArray(value)) value.forEach((entry) => params.append(key, entry));
    else if (value !== undefined) params.set(key, String(value));
  }
  return params.size ? `${path}?${params}` : path;
}

export const api = {
  login: (body: LoginRequest) => json<TokenResponse>("/auth/login", { method: "POST", body }),
  sendSignupCode: (email: string) =>
    json<SignupChallenge>("/auth/signup/code", { method: "POST", body: { email } }),
  signup: (body: SignupRequest) => json<TokenResponse>("/auth/signup", { method: "POST", body }),
  demoToken: (body: EvaluationRequest) => json<TokenResponse>("/eval/token", { method: "POST", body }),
  getProfile: (token: string, signal?: AbortSignal) => json<Profile>("/profile", { token, signal }),
  updateProfile: (token: string, body: ProfilePatch) => json<Profile>("/profile", { method: "PATCH", token, body }),
  searchRestaurants: (token: string, filters?: SearchFilters) =>
    json<SearchResult>(withQuery("/restaurants", filters), { token }),
  getMenu: (token: string, id: string, filters?: MenuFilters) =>
    json<MenuResult>(withQuery(`/restaurants/${encodeURIComponent(id)}/menu`, filters), { token }),
  getCart: (token: string, signal?: AbortSignal) => json<CartView>("/cart", { token, signal }),
  addCartItem: (token: string, body: { dish_id: string; quantity?: number; reset_cart?: boolean }) =>
    json<CartView>("/cart", { method: "POST", token, body }),
  setCartItem: (token: string, body: SetCartItem) =>
    json<CartView>("/cart", { method: "PATCH", token, body }),
  clearCart: (token: string) => json<CartView>("/cart", { method: "DELETE", token }),
  listOrders: (token: string, page?: { limit: number; offset: number }, signal?: AbortSignal) => json<OrderView[]>(
    page ? `/orders?limit=${page.limit}&offset=${page.offset}` : "/orders", { token, signal },
  ),
  previewOrder: (token: string) => json<OrderPreview>("/orders/preview", { method: "POST", token }),
  placeOrder: (token: string, body: { confirmation_id: string; high_value_confirmed?: boolean }) =>
    json<OrderView>("/orders", { method: "POST", token, body }),
  getOrder: (token: string, id: string) => json<OrderView>(orderPath(id), { token }),
  cancelOrder: (token: string, id: string) => json<OrderView>(`${orderPath(id)}/cancel`, { method: "POST", token }),
};
