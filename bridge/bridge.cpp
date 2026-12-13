#include "PluginInterface.h"

using Window = void*;
using Module = void*;
using Word = unsigned long long;
using SignedWord = long long;
using Procedure = SignedWord (*)(Window, unsigned int, Word, SignedWord, Word, Word);
using WindowCallback = int (*)(Window, SignedWord);

extern "C" {
__declspec(dllimport) unsigned long GetModuleFileNameW(Module, wchar_t*, unsigned long);
__declspec(dllimport) unsigned long GetPrivateProfileStringW(const wchar_t*, const wchar_t*, const wchar_t*, wchar_t*, unsigned long, const wchar_t*);
__declspec(dllimport) unsigned long GetCurrentThreadId();
__declspec(dllimport) Module LoadLibraryW(const wchar_t*);
__declspec(dllimport) void* GetProcAddress(Module, const char*);
__declspec(dllimport) wchar_t* lstrcpyW(wchar_t*, const wchar_t*);
__declspec(dllimport) const wchar_t* StrStrW(const wchar_t*, const wchar_t*);
__declspec(dllimport) void* ShellExecuteW(Window, const wchar_t*, const wchar_t*, const wchar_t*, const wchar_t*, int);
__declspec(dllimport) int EnumThreadWindows(unsigned long, WindowCallback, SignedWord);
__declspec(dllimport) int GetClassNameW(Window, wchar_t*, int);
__declspec(dllimport) int GetWindowTextW(Window, wchar_t*, int);
__declspec(dllimport) SignedWord SendMessageW(Window, unsigned int, Word, SignedWord);
__declspec(dllimport) int SetWindowSubclass(Window, Procedure, Word, Word);
__declspec(dllimport) int RemoveWindowSubclass(Window, Procedure, Word);
__declspec(dllimport) SignedWord DefSubclassProc(Window, unsigned int, Word, SignedWord);
__declspec(dllimport) Window FindWindowW(const wchar_t*, const wchar_t*);
__declspec(dllimport) int IsIconic(Window);
__declspec(dllimport) int ShowWindow(Window, int);
__declspec(dllimport) int SetForegroundWindow(Window);
extern char __ImageBase;
int _fltused = 0x9875;
}

namespace {
constexpr unsigned int updateTipText = 0x400 + 57;
constexpr unsigned int enumerateTools = 0x400 + 58;
constexpr unsigned int destroyWindow = 0x0082;
constexpr int pathCapacity = 260;
constexpr unsigned int textCapacity = 2048;
struct ToolInfo {
    unsigned int size, flags;
    Window window;
    Word id;
    long left, top, right, bottom;
    Module instance;
    wchar_t* text;
    SignedWord value;
    void* reserved;
};

class WeatherItem;
ITMPlugin* original;
Window tooltip;
wchar_t tooltipText[textCapacity];
wchar_t nodePath[pathCapacity];
wchar_t launcherArguments[pathCapacity * 2];

bool equals(const wchar_t* a, const wchar_t* b) {
    while (*a && *a == *b) { ++a; ++b; }
    return *a == *b;
}

bool contains(const wchar_t* value, const wchar_t* word) {
    return StrStrW(value, word) != nullptr;
}

const wchar_t* weatherIcon(const wchar_t* line) {
    if (contains(line, L"雷") || contains(line, L"冰雹")) return L"⛈️";
    if (contains(line, L"雪") || contains(line, L"冻雨")) return L"🌨️";
    if (contains(line, L"雨")) return L"🌧️";
    if (contains(line, L"雾") || contains(line, L"霾") || contains(line, L"沙尘")) return L"🌫️";
    if (contains(line, L"多云")) return L"⛅";
    if (contains(line, L"阴")) return L"☁️";
    if (contains(line, L"晴")) return L"☀️";
    return L"";
}

void formatTooltip(const wchar_t* text) {
    unsigned int written = 0;
    bool first = true;
    while (*text && written < textCapacity - 1) {
        wchar_t line[1024];
        unsigned int length = 0;
        while (*text && *text != L'\r' && *text != L'\n' && length < 1023) line[length++] = *text++;
        line[length] = L'\0';
        while (*text == L'\r' || *text == L'\n') ++text;
        if (!length || contains(line, L"WeatherPro")) continue;
        if (!first && written < textCapacity - 2) { tooltipText[written++] = L'\r'; tooltipText[written++] = L'\n'; }
        const wchar_t* icon = weatherIcon(line);
        if (*icon && written < textCapacity - 5) {
            while (*icon) tooltipText[written++] = *icon++;
            tooltipText[written++] = L' ';
        }
        for (unsigned int i = 0; i < length && written < textCapacity - 1; ++i) tooltipText[written++] = line[i];
        first = false;
    }
    tooltipText[written] = L'\0';
}

SignedWord updateTooltip(Window window, unsigned int message, Word wParam, SignedWord lParam, Word id, Word) {
    if (message == destroyWindow) {
        RemoveWindowSubclass(window, updateTooltip, id);
        tooltip = nullptr;
    }
    if (message == updateTipText && lParam) {
        auto replacement = *reinterpret_cast<ToolInfo*>(lParam);
        formatTooltip(original->GetTooltipInfo());
        replacement.instance = nullptr;
        replacement.text = tooltipText;
        return DefSubclassProc(window, message, wParam, reinterpret_cast<SignedWord>(&replacement));
    }
    return DefSubclassProc(window, message, wParam, lParam);
}

int findTooltip(Window candidate, SignedWord) {
    wchar_t className[32];
    if (!GetClassNameW(candidate, className, 32) || !equals(className, L"tooltips_class32")) return 1;
    ToolInfo info;
    info.size = sizeof(info);
    if (!SendMessageW(candidate, enumerateTools, 0, reinterpret_cast<SignedWord>(&info))) return 1;
    const auto monitored = (info.flags & 1) ? reinterpret_cast<Window>(info.id) : info.window;
    wchar_t caption[64];
    if (!GetWindowTextW(monitored, caption, 64) || !equals(caption, L"TrafficMonitorTaskbarWindow")) return 1;
    if (SetWindowSubclass(candidate, updateTooltip, 1, 0)) tooltip = candidate;
    return 0;
}

void showForecast(Window owner) {
    auto window = FindWindowW(L"Chrome_WidgetWin_1", L"任务栏天气");
    if (window) {
        if (IsIconic(window)) ShowWindow(window, 9);
        SetForegroundWindow(window);
        return;
    }
    if (*nodePath && *launcherArguments) ShellExecuteW(owner, L"open", nodePath, launcherArguments, nullptr, 0);
}

class WeatherItem final : public IPluginItem {
public:
    IPluginItem* item;
    const wchar_t* GetItemName() const override { return item->GetItemName(); }
    const wchar_t* GetItemId() const override { return item->GetItemId(); }
    const wchar_t* GetItemLableText() const override { return item->GetItemLableText(); }
    const wchar_t* GetItemValueText() const override { return item->GetItemValueText(); }
    const wchar_t* GetItemValueSampleText() const override { return item->GetItemValueSampleText(); }
    bool IsCustomDraw() const override { return item->IsCustomDraw(); }
    int GetItemWidth() const override { return item->GetItemWidth(); }
    int GetItemWidthEx(void* dc) const override { return item->GetItemWidthEx(dc); }
    void DrawItem(void* dc, int x, int y, int width, int height, bool dark) override {
        if (!tooltip) EnumThreadWindows(GetCurrentThreadId(), findTooltip, 0);
        item->DrawItem(dc, x, y, width, height, dark);
    }
    int OnMouseEvent(MouseEventType type, int x, int y, void* window, int flags) override {
        if (type == MT_LCLICKED && (flags & MF_TASKBAR_WND)) {
            showForecast(window);
            return 1;
        }
        return item->OnMouseEvent(type, x, y, window, flags);
    }
    int OnKeboardEvent(int key, bool ctrl, bool shift, bool alt, void* window, int flags) override {
        return item->OnKeboardEvent(key, ctrl, shift, alt, window, flags);
    }
    void* OnItemInfo(ItemInfoType type, void* p1, void* p2) override { return item->OnItemInfo(type, p1, p2); }
    int IsDrawResourceUsageGraph() const override { return item->IsDrawResourceUsageGraph(); }
    float GetResourceUsageGraphValue() const override { return item->GetResourceUsageGraphValue(); }
};

constinit WeatherItem mainItem{};

class WeatherPlugin final : public ITMPlugin {
public:
    int GetAPIVersion() const override { return original->GetAPIVersion(); }
    IPluginItem* GetItem(int index) override {
        auto item = original->GetItem(index);
        if (index != 0 || !item) return item;
        mainItem.item = item;
        return &mainItem;
    }
    void DataRequired() override { original->DataRequired(); }
    OptionReturn ShowOptionsDialog(void* parent) override { return original->ShowOptionsDialog(parent); }
    const wchar_t* GetInfo(PluginInfoIndex index) override { return original->GetInfo(index); }
    void OnMonitorInfo(const MonitorInfo& info) override { original->OnMonitorInfo(info); }
    const wchar_t* GetTooltipInfo() override { return original->GetTooltipInfo(); }
    void OnExtenedInfo(ExtendedInfoIndex index, const wchar_t* data) override { original->OnExtenedInfo(index, data); }
    void* GetPluginIcon() override { return original->GetPluginIcon(); }
    int GetCommandCount() override { return original->GetCommandCount(); }
    const wchar_t* GetCommandName(int index) override { return original->GetCommandName(index); }
    void* GetCommandIcon(int index) override { return original->GetCommandIcon(index); }
    void OnPluginCommand(int index, void* window, void* data) override { original->OnPluginCommand(index, window, data); }
    int IsCommandChecked(int index) override { return original->IsCommandChecked(index); }
    void OnInitialize(ITrafficMonitor* app) override { original->OnInitialize(app); }
};

constinit WeatherPlugin plugin{};
}

extern "C" __declspec(dllexport) ITMPlugin* TMPluginGetInstance() {
    if (original) return &plugin;
    wchar_t modulePath[pathCapacity];
    const auto length = GetModuleFileNameW(&__ImageBase, modulePath, pathCapacity);
    if (!length || length >= pathCapacity - 32) return nullptr;
    auto lastSeparator = modulePath + length - 1;
    while (lastSeparator > modulePath && *lastSeparator != L'\\') --lastSeparator;
    if (*lastSeparator != L'\\') return nullptr;
    lstrcpyW(lastSeparator + 1, L"campus-weather.ini");
    GetPrivateProfileStringW(L"app", L"node", L"", nodePath, pathCapacity, modulePath);
    GetPrivateProfileStringW(L"app", L"arguments", L"", launcherArguments, pathCapacity * 2, modulePath);
    lstrcpyW(lastSeparator + 1, L"vendor\\WeatherPro.dll");
    const auto library = LoadLibraryW(modulePath);
    if (!library) return nullptr;
    const auto getOriginal = reinterpret_cast<ITMPlugin* (*)()>(GetProcAddress(library, "TMPluginGetInstance"));
    if (getOriginal) original = getOriginal();
    return original ? &plugin : nullptr;
}
