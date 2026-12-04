import type { ApiPage } from '../interfaces/ApiPage';
import { isRecord } from './record';

export function apiPage(value: unknown): ApiPage {
    if (!isRecord(value) || !Array.isArray(value.items)) {
        throw new Error('小說列表回應格式不相容');
    }
    const pageNumber = value.pageNumber;
    if (
        pageNumber !== undefined &&
        (typeof pageNumber !== 'number' ||
            !Number.isSafeInteger(pageNumber) ||
            pageNumber < 0)
    ) {
        throw new Error('小說列表回應頁數不正確');
    }
    return { items: value.items, pageNumber };
}

export function volumeIds(value: unknown): string[] {
    if (!isRecord(value) || !Array.isArray(value.volumeJp)) {
        throw new Error('文庫回應缺少 volumeJp');
    }
    return [
        ...new Set(
            value.volumeJp.map((volume) => {
                if (!isRecord(volume) || typeof volume.volumeId !== 'string') {
                    throw new Error('文庫回應缺少 volumeId');
                }
                return volume.volumeId;
            }),
        ),
    ];
}

export function favoredWenkuIds(items: unknown[]): string[] {
    return [
        ...new Set(
            items.map((item) => {
                if (!isRecord(item) || typeof item.id !== 'string') {
                    throw new Error('收藏文庫回應缺少 id');
                }
                return item.id;
            }),
        ),
    ];
}
