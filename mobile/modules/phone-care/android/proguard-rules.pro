# Shizuku starts these classes by their names, in other processes.
-keep class expo.modules.phonecare.ControlService { <init>(...); }
# The library for "Hey Ultron" calls these from C++, by name.
-keep class com.k2fsa.sherpa.onnx.** { *; }
