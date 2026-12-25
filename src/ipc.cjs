'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { installLandscape, landscapeInfo } = require('./landscape.cjs');
const { planMove, moveData } = require('./data-location.cjs');

function registerHandlers({ dialog, locationPointer, ipcMain, shell, app, engine, microsoft, state, publish, trusted, result, prepare, getWindow, getUpdater, getMonitor, smoke }) {
  ipcMain.handle('launcher:open-logs', event => { trusted(event); shell.showItemInFolder(path.join(engine.root, 'game-launch.log')); return { ok: true }; });
  ipcMain.handle('launcher:open-game-folder', async event => {
    trusted(event);
    return result(async () => {
      await fs.mkdir(engine.game, { recursive: true });
      const failure = await shell.openPath(engine.game);
      if (failure) throw new Error('Não consegui abrir a pasta do jogo.');
      return {};
    });
  });
  ipcMain.handle('launcher:move-data', async event => {
    trusted(event);
    return result(() => prepare(async () => {
      if (!locationPointer) throw new Error('Mudar a pasta do jogo só está disponível no Windows.');
      if (state.gameRunning || await engine.javaRunning()) throw new Error('Feche o Minecraft antes de mudar a pasta do jogo.');
      const picked = await dialog.showOpenDialog(getWindow(), { title: 'Onde guardar o jogo? Será criada uma pasta HollowSMP.', buttonLabel: 'Escolher', properties: ['openDirectory', 'createDirectory'] });
      if (picked.canceled || !picked.filePaths[0]) return {};
      publish({ text: 'Verificando a pasta…' });
      const plan = await planMove({ from: engine.root, chosen: picked.filePaths[0] });
      const size = (plan.bytes / 1024 ** 3).toFixed(1);
      const confirm = await dialog.showMessageBox(getWindow(), { type: 'question', title: 'AVERON SMP', buttons: ['Cancelar', 'Mover'], defaultId: 0, cancelId: 0, message: 'Mover a pasta do jogo?', detail: `De: ${plan.from}\nPara: ${plan.to}\n\n${size} GB serão movidos. Isso pode demorar alguns minutos; não desligue o computador.` });
      if (confirm.response !== 1) return {};
      publish({ text: 'Movendo os arquivos do jogo…' });
      const { leftover } = await moveData(plan, { pointer: locationPointer, defaultRoot: engine.system.defaultRoot, onProgress: (done, total) => engine.progress('Movendo os arquivos do jogo…', done, total) });
      await dialog.showMessageBox(getWindow(), { type: 'info', title: 'AVERON SMP', message: 'Pasta movida. O launcher vai reiniciar.', detail: leftover ? `Alguns arquivos antigos não puderam ser apagados em ${plan.from}. Pode apagar essa pasta depois.` : plan.to });
      app.relaunch(); app.quit();
      return {};
    }));
  });
  ipcMain.handle('launcher:landscape', async (event, options) => {
    trusted(event);
    return result(() => prepare(async () => {
      if (state.gameRunning || engine.gameProcess) throw new Error('Feche o Minecraft antes de baixar a paisagem.');
      await engine.saveSettings(options, { requireNickname: false });
      await engine.ensureServerList();
      const installed = await installLandscape(engine, { directory: options?.landscapeDirectory });
      return { message: installed.alreadyInstalled ? 'Essa paisagem já está instalada.' : 'Paisagem instalada. O Distant Horizons usará o LOD ao entrar no servidor.' };
    }));
  });
  ipcMain.handle('launcher:update-check', async event => { trusted(event); return result(async () => { await getUpdater()?.boot(); return {}; }); });
  ipcMain.handle('launcher:update-install', async event => { trusted(event); return result(async () => { await getUpdater()?.install(); return {}; }); });
  ipcMain.handle('launcher:server-refresh', async event => { trusted(event); if (!smoke) await getMonitor().refresh(true); return { ok: true }; });
  ipcMain.handle('launcher:state', async event => { trusted(event); return { ...state, dataFolder: engine.root, canMoveData: Boolean(locationPointer), memory: engine.memory, landscapeInfo: await landscapeInfo(engine.assets), account: await microsoft.publicAccount(), ready: await engine.ready(), settings: await engine.loadSettings(), version: app.getVersion() }; });
  ipcMain.handle('launcher:save', async (event, options) => {
    trusted(event);
    return result(async () => { if (state.busy || state.updating || state.startup?.visible) return {}; await engine.saveSettings(options); return {}; });
  });
  ipcMain.handle('launcher:play', async (event, options) => {
    trusted(event);
    return result(() => prepare(async () => {
      const selected = engine.validateOptions(options);
      if (state.gameRunning || engine.gameProcess) throw new Error('O Minecraft já está aberto.');
      await engine.saveSettings(selected);
      const account = selected.mode === 'microsoft' ? await microsoft.authenticate() : undefined;
      publish({ account: await microsoft.publicAccount() });
      if (!await engine.ready()) await engine.install();
      await engine.ensureServerList();
      // The landscape is optional: failing to fetch it must not keep the player out of the server.
      let notice;
      if (selected.landscape) {
        try { await installLandscape(engine, { directory: options?.landscapeDirectory }); }
        catch (error) {
          if (error.code === 'LANDSCAPE_SELECTION_REQUIRED') throw error;
          notice = `O jogo foi aberto sem atualizar a paisagem: ${error.message} Tente depois em "Baixar agora", com o jogo fechado.`;
        }
      }
      // A first installation can outlast a short session. Refresh before launching.
      const identity = account ? await microsoft.authenticate() : undefined;
      const pid = await engine.launch(identity?.name || selected.nickname, selected.ram, identity);
      publish({ gameRunning: true });
      return { pid, ...(notice ? { message: notice } : {}) };
    }));
  });
  ipcMain.handle('launcher:reset', async (event, options) => {
    trusted(event);
    return result(() => prepare(async () => {
      if (state.gameRunning) throw new Error('Feche o Minecraft antes de resetar.');
      const selected = engine.validateOptions(options, { requireNickname: false });
      publish({ text: 'Limpando a instalação…' });
      await engine.reset();
      await engine.saveSettings(selected, { requireNickname: false });
      microsoft.session = null;
      publish({ account: null });
      await engine.install();
      return { settings: selected, message: 'Instalação renovada. Nickname, opções, paisagem do Distant Horizons e schematics foram preservados. Clique em Jogar e entre no servidor para receber o modpack.' };
    }));
  });
  ipcMain.handle('launcher:logout', async event => { trusted(event); return result(async () => {
    if (state.busy || state.gameRunning || state.updating || state.startup?.visible) throw new Error('Feche o jogo e aguarde a preparação para sair da conta.');
    await microsoft.logout(); publish({ account: null }); return {};
  }); });
  ipcMain.on('launcher:cancel-login', event => { trusted(event); microsoft.cancel(); });
  ipcMain.on('window:minimize', event => { trusted(event); getWindow().minimize(); });
  ipcMain.on('window:close', event => { trusted(event); if (!state.busy) getWindow().close(); });
}

module.exports = { registerHandlers };
