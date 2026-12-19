import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { Alert, Share } from 'react-native';

/** After a crash, offers the error the app kept (YtdlpModule.kt) to send on. Nothing is sent by itself. */
export function offerCrashReport() {
  try {
    const file = new File(Paths.document, 'crash.txt');
    if (!file.exists) return;
    const message = `UniPlayer ${Constants.expoConfig?.version} crashed\n${file.textSync()}`;
    file.delete();
    Alert.alert('UniPlayer stopped last time', `You can send the error to whoever makes the app, so it can be fixed.\n\n${message.slice(0, 400)}`, [
      { text: 'Close' },
      { text: 'Send…', onPress: () => Share.share({ message: message.slice(0, 20_000) }) }, // a longer text can't be shared
    ]);
  } catch {
    // a report that can't be read shouldn't stop the app
  }
}
