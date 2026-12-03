import api from '@/lib/api';

export interface MobileManagerDirective {
    id: string;
    actionType: string;
    summary: string;
    status: 'PENDING_DESKTOP' | 'APPLIED' | 'FAILED' | 'CANCELLED';
    requestedByName: string;
    error?: string | null;
    createdAt: string;
    appliedAt?: string | null;
}

export interface MobileManagerOverview {
    report: any;
    syncedAt: string | null;
    directives: MobileManagerDirective[];
}

export const mobileManagerService = {
    async getOverview(): Promise<MobileManagerOverview> {
        const res = await api.get('/manager/overview');
        return res.data.data;
    },

    async ask(question: string, history: Array<{ role: string; text: string }> = []) {
        const res = await api.post('/manager/ask', { question, history });
        return res.data.data as { text: string; mode: 'GEMINI' | 'OFFLINE_RULES'; highlights: string[] };
    },

    async refreshIdeas() {
        const res = await api.post('/manager/ideas/refresh');
        return res.data.data;
    },

    async submitAction(payload: Record<string, any>) {
        const res = await api.post('/manager/actions', payload);
        return res.data as {
            success: boolean;
            mode?: string;
            message: string;
            directiveId?: string;
            error?: string;
        };
    },

    async getConfig() {
        const res = await api.get('/manager/config');
        return res.data.data;
    },

    async saveConfig(config: Record<string, any>) {
        const res = await api.post('/manager/config', config);
        return res.data.data;
    },

    async getMcpInfo() {
        const res = await api.get('/manager/mcp-info');
        return res.data.data as { mcpUrl: string; sseUrl: string; oauthMetadataUrl: string; username: string };
    },

    async createMcpToken(allowActions = true) {
        const res = await api.post('/manager/mcp-token', { allowActions });
        return res.data.data as { mcpUrl: string; sseUrl: string; token: string; scope: string; expiresInDays: number };
    },

    async revokeAiSessions() {
        const res = await api.post('/manager/revoke-ai-sessions');
        return res.data as { success: boolean; token?: string; tokenVersion?: number; message?: string };
    },
};
