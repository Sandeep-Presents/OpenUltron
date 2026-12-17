package expo.modules.phonecare;

interface IControlService {
    // Shizuku calls this number to stop the service.
    void destroy() = 16777114;
    /** The exit code, a line break, then what the command printed. */
    String run(String action, String app, String permission) = 1;
}
