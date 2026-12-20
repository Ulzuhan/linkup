// A quick burst across tabs can exhaust the shared read budget. Respect a
// short server-provided delay once within the original request deadline.
export async function requestReport(key: string, signal: AbortSignal) {
  const read = () =>
    fetch("/api/library/analytics?" + key, {
      signal,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
  const response = await read();
  if (response.status !== 429) return response;
  const delay = response.headers.get("Retry-After") || "";
  if (!/^[1-5]$/.test(delay)) return response;
  await response.body?.cancel();
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        signal.removeEventListener("abort", cancel);
        resolve();
      },
      Number(delay) * 1000,
    );
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
  return read();
}
