import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";

export interface ProxyHttpResponse {
  status: number;
  location: string | null;
  contentType: string;
  buffer: Buffer;
}

function defaultPort(protocol: string): string {
  if (protocol === "https:") {
    return "443";
  }
  if (protocol === "http:") {
    return "80";
  }
  if (protocol === "socks5:" || protocol === "socks5h:") {
    return "1080";
  }
  return "";
}

function stripBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "").toLowerCase();
}

function isBypassedByNoProxy(target: URL): boolean {
  const raw = process.env.NO_PROXY || process.env.no_proxy || "";
  if (!raw.trim()) {
    return false;
  }
  const targetHost = stripBrackets(target.hostname);
  const targetPort = target.port || defaultPort(target.protocol);

  for (const part of raw.split(",")) {
    const entry = part.trim().toLowerCase();
    if (!entry) {
      continue;
    }
    if (entry === "*") {
      return true;
    }
    let entryHost = entry;
    let entryPort = "";
    if (entry.startsWith("[")) {
      const closing = entry.indexOf("]");
      if (closing === -1) {
        continue;
      }
      entryHost = entry.slice(1, closing);
      if (entry[closing + 1] === ":") {
        entryPort = entry.slice(closing + 2);
      }
    } else {
      const colon = entry.lastIndexOf(":");
      if (colon > 0 && entry.indexOf(":") === colon) {
        entryHost = entry.slice(0, colon);
        entryPort = entry.slice(colon + 1);
      }
    }
    if (entryPort && entryPort !== targetPort) {
      continue;
    }
    const normalized = entryHost.replace(/^\./, "");
    if (!normalized) {
      continue;
    }
    if (targetHost === normalized || targetHost.endsWith(`.${normalized}`)) {
      return true;
    }
  }
  return false;
}

export function resolveProxyForUrl(target: URL): URL | null {
  if (isBypassedByNoProxy(target)) {
    return null;
  }
  const raw =
    target.protocol === "https:"
      ? process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.ALL_PROXY ||
        process.env.all_proxy
      : process.env.HTTP_PROXY ||
        process.env.http_proxy ||
        process.env.ALL_PROXY ||
        process.env.all_proxy;
  if (!raw?.trim()) {
    return null;
  }
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "socks5:" ||
      parsed.protocol === "socks5h:"
    ) {
      return parsed;
    }
  } catch {
    // Ignore malformed proxy env values.
  }
  return null;
}

function proxyAuthorizationHeader(proxy: URL): string | null {
  if (!proxy.username && !proxy.password) {
    return null;
  }
  const user = decodeURIComponent(proxy.username);
  const pass = decodeURIComponent(proxy.password);
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

function createSocketReader(socket: net.Socket) {
  let buffered: Buffer = Buffer.alloc(0);
  let pending: {
    length: number;
    resolve: (chunk: Buffer) => void;
    reject: (error: Error) => void;
    signal: AbortSignal;
    onAbort: () => void;
  } | null = null;
  let closedError: Error | null = null;

  const tryFulfill = () => {
    if (!pending) {
      return;
    }
    if (buffered.length >= pending.length) {
      const current = pending;
      pending = null;
      current.signal.removeEventListener("abort", current.onAbort);
      const result = buffered.subarray(0, current.length);
      buffered = buffered.subarray(current.length);
      current.resolve(result);
    } else if (closedError) {
      const current = pending;
      pending = null;
      current.signal.removeEventListener("abort", current.onAbort);
      current.reject(closedError);
    }
  };

  const onData = (chunk: Buffer) => {
    buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
    tryFulfill();
  };
  const onError = (error: Error) => {
    closedError = error;
    tryFulfill();
  };
  const onClose = () => {
    closedError = closedError || new Error("代理连接已关闭");
    tryFulfill();
  };

  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", onClose);

  return {
    read(length: number, signal: AbortSignal): Promise<Buffer> {
      return new Promise((resolve, reject) => {
        if (buffered.length >= length) {
          const result = buffered.subarray(0, length);
          buffered = buffered.subarray(length);
          resolve(result);
          return;
        }
        if (closedError) {
          reject(closedError);
          return;
        }
        const onAbort = () => {
          pending = null;
          socket.destroy();
          reject(new Error("代理请求超时"));
        };
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        pending = { length, resolve, reject, signal, onAbort };
      });
    },
    release() {
      socket.pause();
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (buffered.length) {
        socket.unshift(buffered);
        buffered = Buffer.alloc(0);
      }
    },
  };
}

function openHttpConnectTunnel(
  proxy: URL,
  target: URL,
  signal: AbortSignal,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxy.port || defaultPort(proxy.protocol));
    const targetPort = Number(target.port || defaultPort(target.protocol));
    const hostHeader = `${target.hostname}:${targetPort}`;
    const auth = proxyAuthorizationHeader(proxy);
    const headers: Record<string, string> = {
      Host: hostHeader,
      "Proxy-Connection": "Keep-Alive",
    };
    if (auth) {
      headers["Proxy-Authorization"] = auth;
    }

    const requestModule = proxy.protocol === "https:" ? https : http;
    const req = requestModule.request({
      host: stripBrackets(proxy.hostname),
      port: proxyPort,
      method: "CONNECT",
      path: hostHeader,
      headers,
      signal,
    });

    req.on("connect", (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`代理隧道失败 (${res.statusCode})`));
        return;
      }
      if (head.length) {
        socket.unshift(head);
      }
      resolve(socket);
    });
    req.on("error", reject);
    req.end();
  });
}

async function openSocks5Tunnel(
  proxy: URL,
  target: URL,
  signal: AbortSignal,
): Promise<net.Socket> {
  const proxyPort = Number(proxy.port || defaultPort(proxy.protocol));
  const targetPort = Number(target.port || defaultPort(target.protocol));
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const conn = net.connect({
      host: stripBrackets(proxy.hostname),
      port: proxyPort,
    });
    const onAbort = () => {
      conn.destroy();
      reject(new Error("代理请求超时"));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    conn.once("connect", () => {
      signal.removeEventListener("abort", onAbort);
      conn.off("error", onError);
      resolve(conn);
    });
    const onError = (error: Error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    };
    conn.once("error", onError);
  });

  const reader = createSocketReader(socket);
  try {
    const hasAuth = Boolean(proxy.username || proxy.password);
    const methods = hasAuth ? [0x00, 0x02] : [0x00];
    socket.write(Buffer.from([0x05, methods.length, ...methods]));

    const greeting = await reader.read(2, signal);
    if (greeting[0] !== 0x05) {
      throw new Error("无效的 SOCKS5 响应");
    }
    if (greeting[1] === 0x02) {
      if (!hasAuth) {
        throw new Error("SOCKS5 代理需要认证");
      }
      const user = Buffer.from(decodeURIComponent(proxy.username), "utf8");
      const pass = Buffer.from(decodeURIComponent(proxy.password), "utf8");
      if (user.length > 255 || pass.length > 255) {
        throw new Error("SOCKS5 代理凭据过长");
      }
      socket.write(
        Buffer.concat([
          Buffer.from([0x01, user.length]),
          user,
          Buffer.from([pass.length]),
          pass,
        ]),
      );
      const authReply = await reader.read(2, signal);
      if (authReply[1] !== 0x00) {
        throw new Error("SOCKS5 代理认证失败");
      }
    } else if (greeting[1] !== 0x00) {
      throw new Error("SOCKS5 代理拒绝认证方式");
    }

    const hostBytes = Buffer.from(stripBrackets(target.hostname), "utf8");
    if (hostBytes.length > 255) {
      throw new Error("目标域名过长");
    }
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    socket.write(
      Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, hostBytes.length]),
        hostBytes,
        portBuf,
      ]),
    );

    const head = await reader.read(4, signal);
    if (head[0] !== 0x05 || head[1] !== 0x00) {
      throw new Error(`SOCKS5 代理连接失败 (${head[1]})`);
    }
    if (head[3] === 0x01) {
      await reader.read(4 + 2, signal);
    } else if (head[3] === 0x03) {
      const len = (await reader.read(1, signal))[0];
      await reader.read(len + 2, signal);
    } else if (head[3] === 0x04) {
      await reader.read(16 + 2, signal);
    } else {
      throw new Error("未知的 SOCKS5 地址类型");
    }

    reader.release();
    return socket;
  } catch (error) {
    reader.release();
    socket.destroy();
    throw error;
  }
}

function readLimitedResponse(
  res: http.IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const encoding = (res.headers["content-encoding"] || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    let stream: NodeJS.ReadableStream = res;
    if (encoding === "gzip" || encoding === "x-gzip") {
      const gunzip = zlib.createGunzip();
      res.pipe(gunzip);
      stream = gunzip;
    } else if (encoding === "deflate") {
      const inflate = zlib.createInflate();
      res.pipe(inflate);
      stream = inflate;
    } else if (encoding === "br") {
      const brotli = zlib.createBrotliDecompress();
      res.pipe(brotli);
      stream = brotli;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (err) {
        res.destroy();
        reject(err);
      } else {
        resolve(Buffer.concat(chunks));
      }
    };

    const onAbort = () => finish(new Error("请求超时"));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });

    stream.on("data", (chunk: Buffer) => {
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        res.destroy();
        finish();
        return;
      }
      chunks.push(
        chunk.length > remaining ? chunk.subarray(0, remaining) : chunk,
      );
      total += Math.min(chunk.length, remaining);
      if (total >= maxBytes) {
        res.destroy();
        finish();
      }
    });
    stream.on("end", () => finish());
    stream.on("error", (error) => {
      // Destroying upstream early when maxBytes is reached can emit a zlib error.
      if (total >= maxBytes) {
        finish();
      } else {
        finish(error as Error);
      }
    });
    res.on("error", (error) => finish(error));
  });
}

export async function requestViaProxy(
  target: URL,
  proxy: URL,
  options: {
    headers: Record<string, string>;
    timeoutMs: number;
    maxBytes: number;
  },
): Promise<ProxyHttpResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const { signal } = controller;

  try {
    const requestHeaders: Record<string, string> = {
      ...options.headers,
      "Accept-Encoding": "gzip, deflate, br",
      Connection: "close",
    };

    const isHttpProxy =
      proxy.protocol === "http:" || proxy.protocol === "https:";

    if (isHttpProxy && target.protocol === "http:") {
      const proxyPort = Number(proxy.port || defaultPort(proxy.protocol));
      const auth = proxyAuthorizationHeader(proxy);
      if (auth) {
        requestHeaders["Proxy-Authorization"] = auth;
      }
      requestHeaders.Host = target.host;
      const mod = proxy.protocol === "https:" ? https : http;
      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = mod.request(
          {
            host: stripBrackets(proxy.hostname),
            port: proxyPort,
            method: "GET",
            path: target.href,
            headers: requestHeaders,
            signal,
          },
          resolve,
        );
        req.on("error", reject);
        req.end();
      });
      const status = res.statusCode || 0;
      const location =
        typeof res.headers.location === "string" ? res.headers.location : null;
      const contentType =
        typeof res.headers["content-type"] === "string"
          ? res.headers["content-type"]
          : "";
      if (status >= 300 && status < 400 && location) {
        res.resume();
        return { status, location, contentType, buffer: Buffer.alloc(0) };
      }
      if (status < 200 || status >= 300) {
        res.resume();
        return null;
      }
      const buffer = await readLimitedResponse(res, options.maxBytes, signal);
      return { status, location: null, contentType, buffer };
    }

    const rawSocket = isHttpProxy
      ? await openHttpConnectTunnel(proxy, target, signal)
      : await openSocks5Tunnel(proxy, target, signal);

    const transportSocket =
      target.protocol === "https:"
        ? await new Promise<tls.TLSSocket>((resolve, reject) => {
            const ts = tls.connect({
              socket: rawSocket,
              servername: stripBrackets(target.hostname),
            });
            const onAbort = () => {
              ts.destroy();
              reject(new Error("代理请求超时"));
            };
            const onError = (error: Error) => {
              signal.removeEventListener("abort", onAbort);
              ts.destroy();
              reject(error);
            };
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener("abort", onAbort, { once: true });
            ts.once("error", onError);
            ts.once("secureConnect", () => {
              signal.removeEventListener("abort", onAbort);
              ts.off("error", onError);
              resolve(ts);
            });
          })
        : rawSocket;

    const mod = target.protocol === "https:" ? https : http;
    const agent =
      target.protocol === "https:"
        ? new https.Agent({ keepAlive: false })
        : new http.Agent({ keepAlive: false });
    (
      agent as http.Agent & {
        createConnection: () => net.Socket;
      }
    ).createConnection = () => transportSocket;

    const targetPort = Number(target.port || defaultPort(target.protocol));
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = mod.request(
        {
          host: stripBrackets(target.hostname),
          port: targetPort,
          method: "GET",
          path: `${target.pathname}${target.search}`,
          headers: {
            ...requestHeaders,
            Host: target.host,
          },
          agent,
          signal,
        },
        resolve,
      );
      req.on("error", (error) => {
        transportSocket.destroy();
        reject(error);
      });
      req.end();
    });

    const status = res.statusCode || 0;
    const location =
      typeof res.headers.location === "string" ? res.headers.location : null;
    const contentType =
      typeof res.headers["content-type"] === "string"
        ? res.headers["content-type"]
        : "";
    if (status >= 300 && status < 400 && location) {
      res.resume();
      return { status, location, contentType, buffer: Buffer.alloc(0) };
    }
    if (status < 200 || status >= 300) {
      res.resume();
      return null;
    }
    const buffer = await readLimitedResponse(res, options.maxBytes, signal);
    return { status, location: null, contentType, buffer };
  } finally {
    clearTimeout(timer);
  }
}
