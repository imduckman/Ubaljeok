import logging

class HideVideoInput(logging.Filter):
    def filter(self, record):
        return "/diary/provider-input/" not in record.getMessage()

logging.getLogger("uvicorn.access").addFilter(HideVideoInput())
