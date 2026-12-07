// 将管理进程发送的停止请求交给各入口已有的优雅关停逻辑。
if (process.send) {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (!process.emit("SIGTERM")) process.exit(0);
    if (process.connected) process.disconnect();
  };
  process.on("message", (message) => {
    if (message === "pixelforge:shutdown") stop();
  });
  process.once("disconnect", stop);
}
