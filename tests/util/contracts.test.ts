import { describe, it, expect } from 'vitest';
import { webTask, wenkuTask, taskIdentity } from '../../src/util/taskLinks';
import { listQuery, listPage, favoriteSort } from '../../src/util/listQuery';
describe('deployed task and list contracts', () => {
    it('encodes a Wenku filename so the site parser retains percent, slash and question marks', () => {
        const volume = '上巻 / 100% ? 完.epub';
        const task = wenkuTask('book', volume, 'expire');
        const [descriptor, search] = task.split('?');
        expect(decodeURIComponent(descriptor!.split('/')[2]!)).toBe(volume);
        expect(new URLSearchParams(search).get('level')).toBe('expire');
        expect(new URLSearchParams(search).get('useBrowserCrawler')).toBe('false');
        expect(taskIdentity(task.replace('endIndex=65535', 'endIndex=65536'))).toBe(
            taskIdentity(task),
        );
    });

    it('deduplicates legacy tasks missing the new browser-crawler flag', () => {
        expect(
            taskIdentity(
                'web/p/n?level=normal&forceMetadata=false&startIndex=0&endIndex=20',
            ),
        ).toBe(taskIdentity(webTask('/p/n', 0, 20, 'normal')));
        expect(taskIdentity(webTask('/p/n', 0, 20, 'normal', true))).not.toBe(
            taskIdentity(webTask('/p/n', 0, 20, 'normal')),
        );
    });

    it('uses selected URL bitmask and category indices rather than hashed CSS classes', () => {
        const search =
            '?page=3&query=百合&selected=8&selected=2&selected=2&selected=1&selected=2';
        const params = listQuery(search, listPage(search), 50);
        expect(Object.fromEntries(params)).toEqual({
            page: '2',
            pageSize: '50',
            query: '百合',
            provider: 'hameln',
            type: '2',
            level: '2',
            translate: '1',
            sort: '2',
        });
    });

    it('respects both web and Wenku favorite sort indices', () => {
        expect(
            favoriteSort(
                '?selected=255&selected=0&selected=0&selected=0&selected=1',
                false,
            ),
        ).toBe('create');
        expect(favoriteSort('?selected=1', true, 0)).toBe('update');
        expect(favoriteSort('', true)).toBe('create');
    });
});
