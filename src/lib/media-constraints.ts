// 媒体上传与导入共享校验常量（客户端与服务端共用，禁止引入 Node/sharp/fs 依赖）

export const MAX_MEDIA_UPLOAD_BYTES = 10 * 1024 * 1024;

export const SUPPORTED_IMAGE_FORMATS = new Set(["jpeg", "png", "webp", "avif", "gif"]);

export const SUPPORTED_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "avif", "gif"]);

export const SUPPORTED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

export const IMAGE_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  png: "image/png",
  avif: "image/avif",
  gif: "image/gif",
};
