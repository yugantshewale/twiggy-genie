import assert from "node:assert/strict";
import { test } from "node:test";
import { cartReplyText } from "../lib/chat.ts";

test("cart replies keep useful prose and leave the line items and totals to the card", () => {
  assert.equal(cartReplyText([
    "Butter Chicken is in your cart.",
    "",
    "**Cart now**",
    "| Item | Qty | Price | |------|-----|-------| | Butter Chicken | 1 | ₹228 |",
    "Subtotal: ₹228",
    "Delivery fee: ₹30",
    "**Total: ₹258**",
    "",
    "Would you like another dish?",
  ].join("\n")), "Butter Chicken is in your cart.\n\nWould you like another dish?");
});
