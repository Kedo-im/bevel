// Bevel's encrypted link lives in ../shared/secure.ts (shared with Bevel Core), with its
// crypto libraries in ../shared/node_modules. Metro needs to see that folder.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../shared')];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules'), path.resolve(__dirname, '../shared/node_modules')];

module.exports = config;
