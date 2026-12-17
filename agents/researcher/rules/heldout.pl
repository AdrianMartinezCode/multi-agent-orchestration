% The held-out test set lives in a folder named ml-heldout (ADR 0087). Only
% the model-evaluator reads it, with the human's approval. This agent may
% not read it, search it or name it in a command.
uses(no_heldout).
uses(search_scope).
