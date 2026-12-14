/** Kho object (S3 API: Garage ở production, giả trong test). */
export interface ObjectStat {
  size: number;
  contentType: string | null;
  /** sha256 hex của nội dung (API tự đọc và băm). */
  sha256: string;
}

export interface ObjectStorage {
  /** URL để trình duyệt PUT thẳng lên kho; phải gửi đúng header Content-Type. */
  presignPut(key: string, contentType: string, expiresS: number): Promise<string>;
  /** URL tải file, trình duyệt lưu với tên downloadName. */
  presignGet(key: string, downloadName: string, expiresS: number): Promise<string>;
  /** null nếu object chưa có. */
  stat(key: string): Promise<ObjectStat | null>;
  remove(key: string): Promise<void>;
}

/** Token DI; giá trị null khi chưa cấu hình S3 (preview). */
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
