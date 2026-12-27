"use client";

import { Component, type ReactNode } from "react";

export function UnavailableChatCard() {
  return <p className="form-error my-2" role="status">This card couldn’t be displayed.</p>;
}

export class ChatCardBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <UnavailableChatCard />;
    }
    return this.props.children;
  }
}
