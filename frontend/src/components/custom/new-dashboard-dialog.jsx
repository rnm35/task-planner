import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "../ui/button";
import { useRef, useState } from "react";
import { LoaderCircle, Plus } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createBoard } from "@/http/api";

const NewDashboardDialog = () => {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const nameRef = useRef();

  const mutation = useMutation({
    mutationFn: createBoard,
    onSuccess: () => {
      nameRef.current.value = "";
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["boards"] });
    },
  });

  const handleAddNewBoardSubmit = () => {
    mutation.mutate(nameRef.current.value);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="flex  bg-primary  items-center gap-3 rounded-lg px-3 py-2 text-white transition-all  capitalize mt-3">
          <Plus className="h-4 w-4" />
          Create New Board
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Add new board</DialogTitle>
          <DialogDescription>Create a new board in order.</DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="name">Board Name</Label>
          <Input
            ref={nameRef}
            id="name"
            placeholder="i.e Web Development"
            className="col-span-3 mt-3"
            autoFocus={false}
          />
        </div>
        <DialogFooter>
          <Button
            type="submit"
            onClick={handleAddNewBoardSubmit}
            className="text-white"
            disabled={mutation.isPending}
          >
            {mutation.isPending && (
              <LoaderCircle className="h-4 w-4 animate-spin mr-2" />
            )}
            Create New Board
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default NewDashboardDialog;
