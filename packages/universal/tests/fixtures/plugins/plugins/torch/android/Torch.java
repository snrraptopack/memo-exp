package plugins.torch;

import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.Handler;
import android.os.Looper;

import dev.auwla.plugin.FromPage;
import dev.auwla.plugin.Plugin;

public final class Torch extends Plugin {

    private final CameraManager.TorchCallback watching = new CameraManager.TorchCallback() {
        @Override
        public void onTorchModeChanged(String camera, boolean on) {
            emit("change", on);
        }
    };

    /** `torch.isHere` in index.ts. */
    @Override
    public boolean isHere() throws CameraAccessException {
        return cameraWithLight() != null;
    }

    /** `torch.call('set', on)` in index.ts. */
    @FromPage
    public void set(boolean on) throws CameraAccessException {
        cameras().setTorchMode(cameraWithLight(), on);
    }

    /** The first `torch.on('change', …)` in the page. */
    @Override
    public void onListening(String event) {
        cameras().registerTorchCallback(watching, new Handler(Looper.getMainLooper()));
    }

    /** The page has stopped the last one. */
    @Override
    public void onStoppedListening(String event) {
        cameras().unregisterTorchCallback(watching);
    }

    private CameraManager cameras() {
        return activity().getSystemService(CameraManager.class);
    }

    private String cameraWithLight() throws CameraAccessException {
        for (String camera : cameras().getCameraIdList()) {
            Boolean hasLight = cameras().getCameraCharacteristics(camera).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
            if (Boolean.TRUE.equals(hasLight)) {
                return camera;
            }
        }
        return null;
    }
}
