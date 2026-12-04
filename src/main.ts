import { ToolboxApp } from './core/ToolboxApp';
import { AuthService } from './services/AuthService';
import { ApiService } from './services/ApiService';
import { WorkspaceService } from './services/WorkspaceService';
import { SiteAdapter } from './services/SiteAdapter';
import { QueueService } from './services/QueueService';
import { allowedHost } from './util/routes';
import type { RuntimeWindow } from './types/RuntimeWindow';
import './styles/toolbox.css';

const runtime = window as RuntimeWindow;
if (allowedHost(location.hostname) && !runtime._NTRToolBoxInstance) {
    const site = new SiteAdapter();
    const api = new ApiService(new AuthService(localStorage));
    const queue = new QueueService(api, new WorkspaceService(localStorage), site);
    const app = new ToolboxApp(site, queue);
    app.start();
    runtime._NTRToolBoxInstance = true;
    runtime._NoveliaToolBoxApp = app;
    import.meta.hot?.dispose(() => {
        app.dispose();
        delete runtime._NoveliaToolBoxApp;
        delete runtime._NTRToolBoxInstance;
    });
}
import.meta.hot?.accept();
