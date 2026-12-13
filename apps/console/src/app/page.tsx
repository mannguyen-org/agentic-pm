import { APP_NAME, taskStateCount } from '@/lib/app-info';

/** Khung Console (INF-02). Layout và trang thật làm ở UI-01. */
export default function HomePage() {
  return (
    <main>
      <h1>{APP_NAME}</h1>
      <p>Console skeleton · {taskStateCount()} task states · preview GH-01</p>
    </main>
  );
}
