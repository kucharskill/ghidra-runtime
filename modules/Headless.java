// The Windows java launcher converts argv through the system code page.
// Process environment values preserve the original UTF-16 code units.
public final class Headless {
    public static void main(String[] args) throws Exception {
        int count = Integer.parseInt(args[0]);
        String[] input = new String[count + 1];
        input[0] = "ghidra.app.util.headless.AnalyzeHeadless";
        for (int i = 0; i < count; ++i) {
            input[i + 1] = System.getenv("GHIDRA_RUNTIME_ARG_" + i).substring(1);
        }
        ghidra.Ghidra.main(input);
    }
}
