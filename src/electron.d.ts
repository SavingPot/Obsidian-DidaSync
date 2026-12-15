/**
 * Obsidian 桌面端运行时提供 Electron 模块（esbuild 以 external 处理），
 * 仓库不引入 electron 依赖，这里只声明插件实际用到的桌面 API。
 */
declare module "electron" {
    export const shell: {
        openExternal(url: string): Promise<void>;
    };
}
