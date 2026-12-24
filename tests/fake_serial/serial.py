# 測試用的假 pyserial：讓橋接程式在沒裝 pyserial、沒接板子的電腦上也能啟動（它會一直回報找不到板子）
class Serial:
    def __init__(self, *a, **k):
        raise OSError("fake serial: no board")
