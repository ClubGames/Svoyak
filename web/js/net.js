// WebSocket-клиент с автоматическим переподключением.
const OPEN = 1;

export class Net {
  constructor(opts) {
    this.url = opts.url;
    this.onState = opts.onState || (() => {});
    this.onHello = opts.onHello || (() => {});
    this.onError = opts.onError || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onOpen = opts.onOpen || (() => {});
    this.ws = null;
    this.queue = [];
    this.connected = false;
    this.retry = 0;
    this.closedByUser = false;
    this._connect();
  }

  _wsUrl() {
    if (this.url) return this.url;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/ws`;
  }

  _connect() {
    if (this.closedByUser) return;
    try {
      this.ws = new WebSocket(this._wsUrl());
    } catch (e) {
      this._reconnect();
      return;
    }
    this.ws.onopen = () => {
      this.connected = true;
      this.retry = 0;
      this.onOpen();
      const q = this.queue.splice(0);
      for (const m of q) this._send(m);
    };
    this.ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "state") this.onState(msg.state, msg);
      else if (msg.type === "hello") this.onHello(msg);
      else if (msg.type === "error") this.onError(msg.message || "Ошибка");
    };
    this.ws.onclose = () => {
      this.connected = false;
      this.onClose();
      this._reconnect();
    };
    this.ws.onerror = () => {};
  }

  _reconnect() {
    if (this.closedByUser) return;
    this.retry = Math.min(this.retry + 1, 10);
    const delay = Math.min(4000, 300 * this.retry);
    setTimeout(() => this._connect(), delay);
  }

  _send(m) {
    try {
      this.ws.send(JSON.stringify(m));
    } catch {
      this.queue.push(m);
    }
  }

  send(obj) {
    if (this.ws && this.ws.readyState === OPEN) this._send(obj);
    else this.queue.push(obj);
  }

  close() {
    this.closedByUser = true;
    try {
      this.ws && this.ws.close();
    } catch {}
  }
}
