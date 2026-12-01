import { Component, type ReactNode } from "react";

/** If any part of the app throws while drawing, show what broke and a way out instead of a blank page. */
export default class Crash extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="state-msg">
        <h2>Something on this page broke.</h2>
        <p className="hint">Send this line to Claude: <code>{this.state.err.message}</code></p>
        <button type="button" onClick={() => { window.location.hash = "arsenal"; window.location.reload(); }}>Reload</button>
      </div>
    );
  }
}
