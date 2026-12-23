/**
 * QA-01: runner giả cho E2E full stack. Nhận job từ queue BullMQ thật và gọi đúng các endpoint mà
 * runner thật gọi (start → mở run → log → upload artifact → finish → complete), nhưng không clone
 * git, không gọi Claude, không tốn token. Tải file yêu cầu từ kho S3 qua URL ký sẵn để kiểm đường
 * upload của wizard.
 *
 * Biến môi trường: API_URL, RUNNER_TOKEN, REDIS_URL, QUEUE_PREFIX (mặc định agentic-pm).
 */
import { type AgentJob, agentJobSchema, QUEUE_NAME, type RunEvent } from '@agentic-pm/shared';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createApiClient } from '../api-client.js';

/** Đường dẫn artifact runner giả tạo; spec E2E tìm đúng tên này trong màn duyệt. */
export const FAKE_ARTIFACT = 'phan-tich-yeu-cau.md';
export const FAKE_QUESTION = 'Khách cần đăng nhập bằng Google không?';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Thiếu biến ${name}`);
  return v;
}

const api = createApiClient({ apiUrl: need('API_URL'), token: need('RUNNER_TOKEN') });
const log = (m: string) => console.log(`[fake-runner] ${m}`);

async function handle(job: AgentJob): Promise<void> {
  const started = await api.transition(job.taskId, { event: 'start' });
  if (!started.ok) {
    log(`task ${job.taskId}: start bị từ chối (${started.status})`);
    return;
  }
  const run = await api.openRun(job.taskId);
  const at = () => new Date().toISOString();
  let seq = 0;
  const ev = (kind: RunEvent['kind'], text: string): RunEvent => ({
    seq: seq++,
    at: at(),
    kind,
    text,
  });

  // File yêu cầu PM vừa tải lên qua wizard: tải về qua presigned GET như runner thật.
  const files: string[] = [];
  for (const f of run.inputs.requirementFiles) {
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`tải ${f.filename} lỗi HTTP ${res.status}`);
    const text = await res.text();
    files.push(`${f.filename} (${text.length} ký tự)`);
  }
  await api.postEvents(run.runId, [
    ev('info', 'runner giả (QA-01): không gọi Claude'),
    ev('text', `Đã đọc ${files.length} file yêu cầu: ${files.join(', ') || '(không có)'}`),
  ]);

  const body = Buffer.from(
    [
      `# Phân tích yêu cầu: ${run.task.title}`,
      '',
      `Nguồn: ${files.join(', ') || '(không có file)'}`,
      '',
      '## Câu hỏi cho khách',
      '',
      `- ${FAKE_QUESTION}`,
      '',
    ].join('\n'),
    'utf8',
  );
  const uploads = await api.requestUploads(run.runId, [
    { path: FAKE_ARTIFACT, type: 'doc', size: body.length },
  ]);
  for (const u of uploads) await api.putArtifact(u, body);
  await api.postEvents(run.runId, [ev('result', 'Xong phân tích (giả)')]);
  await api.finishRun(run.runId, {
    exitStatus: 'success',
    tokensIn: 1200,
    tokensOut: 300,
    costUsd: 0.01,
  });
  const done = await api.completeRun(run.runId, {
    summary: `Runner giả đã phân tích ${files.length} file yêu cầu.`,
    open_questions: [{ text: FAKE_QUESTION, blocking: false }],
    artifacts: [{ path: FAKE_ARTIFACT, type: 'doc' }],
  });
  log(`task ${job.taskId}: ${done.taskStatus}, PR ${done.prUrl ?? '(không có)'}`);
}

/* c8 ignore start -- điểm vào tiến trình, chỉ chạy trong E2E */
const connection = new Redis(need('REDIS_URL'), { maxRetriesPerRequest: null });
const worker = new Worker<AgentJob>(QUEUE_NAME, (job) => handle(agentJobSchema.parse(job.data)), {
  connection,
  prefix: process.env['QUEUE_PREFIX'] ?? 'agentic-pm',
  concurrency: 1,
});
worker.on('failed', (job, err) => log(`job ${job?.id ?? '?'} lỗi: ${err.message}`));
log(`sẵn sàng: queue ${QUEUE_NAME}`);
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    void worker.close().then(() => {
      connection.disconnect();
      process.exit(0);
    });
  });
}
/* c8 ignore stop */
