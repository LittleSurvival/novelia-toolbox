import type { TranslatorKind } from '../types/TranslatorKind';
import type { WorkspaceData } from '../interfaces/WorkspaceData';
import type { WorkspaceJob } from '../interfaces/WorkspaceJob';
import { isRecord } from '../util/record';
import { taskIdentity } from '../util/taskLinks';

export class WorkspaceService {
    constructor(private readonly storage: Storage) {}

    read(kind: TranslatorKind): WorkspaceData {
        const raw = this.storage.getItem(this.key(kind));
        const defaults: WorkspaceData = {
            workers:
                kind === 'sakura'
                    ? [
                          { id: '共享', endpoint: 'https://sakura-share.one' },
                          { id: '本机', endpoint: 'http://127.0.0.1:8080' },
                          { id: 'AutoDL', endpoint: 'http://127.0.0.1:6006' },
                      ]
                    : [],
            jobs: [],
            uncompletedJobs: [],
        };
        if (!raw) {
            return defaults;
        }
        const stored: unknown = JSON.parse(raw);
        if (!isRecord(stored)) {
            throw new Error('工作區資料格式不相容，已停止修改');
        }
        const data = { ...defaults, ...stored };
        if (
            !isRecord(data) ||
            !Array.isArray(data.workers) ||
            !Array.isArray(data.jobs) ||
            !Array.isArray(data.uncompletedJobs) ||
            !data.workers.every(
                (worker) => isRecord(worker) && typeof worker.id === 'string',
            ) ||
            !data.jobs.every((job) => isRecord(job) && typeof job.task === 'string') ||
            !data.uncompletedJobs.every(
                (job) => isRecord(job) && typeof job.task === 'string',
            )
        ) {
            throw new Error('工作區資料格式不相容，已停止修改');
        }
        return data as unknown as WorkspaceData;
    }

    async addJobs(
        kind: TranslatorKind,
        jobs: WorkspaceJob[],
        signal: AbortSignal,
    ): Promise<WorkspaceJob[]> {
        const route = location.href;
        return this.mutate(kind, signal, (data) => {
            if (location.href !== route) throw new Error('頁面已切換');
            const positions = new Map(
                data.jobs.map((job, index) => [taskIdentity(job.task), index]),
            );
            const added: WorkspaceJob[] = [];
            for (const job of jobs) {
                const entry = { ...job, createAt: Date.now() };
                const key = taskIdentity(job.task);
                const index = positions.get(key);
                if (index === undefined) {
                    positions.set(key, data.jobs.length);
                    data.jobs.push(entry);
                } else if (data.jobs[index]?.finishAt !== undefined) {
                    data.jobs[index] = entry;
                } else {
                    continue;
                }
                added.push(entry);
            }
            return added;
        });
    }

    private key(kind: TranslatorKind): string {
        return `workspace-${kind}`;
    }

    private async mutate<T>(
        kind: TranslatorKind,
        signal: AbortSignal,
        change: (data: WorkspaceData) => T,
    ): Promise<T> {
        signal.throwIfAborted();
        if (!navigator.locks) {
            throw new Error('瀏覽器不支援 Web Locks，已停止工作區修改以避免分頁互相覆蓋');
        }
        const key = this.key(kind);
        return navigator.locks.request(`NTRToolBox:${key}`, { signal }, () => {
            signal.throwIfAborted();
            const oldValue = this.storage.getItem(key);
            const data = this.read(kind);
            const result = change(data);
            const newValue = JSON.stringify(data);
            if (oldValue === newValue) {
                return result;
            }
            this.storage.setItem(key, newValue);
            window.dispatchEvent(
                new StorageEvent('storage', {
                    key,
                    oldValue,
                    newValue,
                    url: location.href,
                    storageArea: this.storage,
                }),
            );
            return result;
        });
    }
}
