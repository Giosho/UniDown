// Stops Metro from picking up a metro.config.js in a parent folder.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
